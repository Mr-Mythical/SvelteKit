import { appendFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const REGIONS = ['us', 'eu', 'kr', 'tw'];
const MINUTE = 60_000;
// Keep a three-minute margin below the workflow's 50-minute job limit.
const PHASE_BUDGETS = { guilds: 14 * MINUTE, discord: 4 * MINUTE, players: 29 * MINUTE };
// Must equal one of the `cron:` lines in .github/workflows/scheduled-jobs.yml
// exactly: a scheduled run gets its cron string back and compares it with this.
// run-scheduled-jobs.test.mjs reads the workflow to check they agree.
export const PLAYER_SCHEDULE = '23 */3 * * *';
// A call cut off on the way (a timeout, a dropped connection, a 5xx) is tried
// again on the queue's next turn; only this many in a row ends the queue.
const MAX_TRANSIENT_IN_A_ROW = 3;
// The leaderboard route reads at most 2 leaderboards a call (the free plan's
// 10 ms of CPU), so a US or EU crawl of about 700 leaderboards takes about 350
// calls. It has to finish within the 12 hours before the crawl starts over,
// which is four player runs: those queues pause less after a call that left
// work, and only a much higher call cap stops them, so the phase budget is
// what ends them.
const LEADERBOARD_PAUSE_MS = 200;
const LEADERBOARD_CALL_CAP = 1000;
const COUNTERS = [
	'guilds',
	'rosters',
	'updated',
	'failed',
	'posted',
	'sent',
	'processed',
	'realmsDone',
	'realmsTotal',
	'boards',
	'runs',
	'characters',
	'checked',
	'found',
	// The guild collector deletes expired sign-in sessions once per run.
	'sessionsDeleted'
];

function buildPhases(env) {
	const plans = [
		{
			name: 'guilds',
			secret: env.COLLECTOR_SECRET,
			paths: REGIONS.map((region) => `/api/collect/guilds?region=${region}`)
		},
		{
			name: 'discord',
			secret: env.DISCORD_CRON_SECRET,
			paths: REGIONS.flatMap((region) => [
				`/api/discord/guild-weekly?region=${region}`,
				`/api/discord/weekly?region=${region}`
			])
		}
	];
	if (env.GITHUB_EVENT_NAME !== 'schedule' || env.TRIGGERING_CRON === PLAYER_SCHEDULE) {
		plans.push({
			name: 'players',
			secret: env.COLLECTOR_SECRET,
			paths: REGIONS.flatMap((region) => [
				`/api/collect/leaderboards?region=${region}&boards=2`,
				`/api/collect/scores?region=${region}&limit=5`
			])
		});
	}
	return plans;
}

function classify(path, body) {
	if (typeof body?.remaining !== 'boolean') return 'invalid response';
	if (path.startsWith('/api/collect/scores?')) {
		if (body.status === 'stalled' && body.remaining) return 'stalled';
		if (body.status === 'pending' && body.remaining) return 'pending';
		if (body.status === 'drained' && !body.remaining) return 'drained';
		// During rollout an older Pages deployment may still use the ambiguous contract.
		if (body.status === undefined) return body.remaining ? 'pending' : 'unverified score response';
		return 'invalid score response';
	}
	return body.remaining ? 'pending' : 'drained';
}

function isLeaderboardQueue(path) {
	return path.startsWith('/api/collect/leaderboards?');
}

/** How long to wait after a call before the next queue's turn. */
export function pauseAfter(path, outcome, { pauseMs, leaderboardPauseMs }) {
	return isLeaderboardQueue(path) && outcome === 'pending' ? leaderboardPauseMs : pauseMs;
}

function isTransient(outcome) {
	return outcome === 'timed out' || outcome === 'request failed' || /^HTTP 5\d\d$/.test(outcome);
}

function totals(body) {
	const fields = COUNTERS.filter((key) => Number.isSafeInteger(body?.[key]) && body[key] >= 0).map(
		(key) => `${key}=${body[key]}`
	);
	if (Array.isArray(body?.failedRealms)) fields.push(`failedRealms=${body.failedRealms.length}`);
	return fields.length ? ` (${fields.join(', ')})` : '';
}

async function requestBatch(origin, path, secret, timeoutMs) {
	const signal = AbortSignal.timeout(timeoutMs);
	try {
		const response = await fetch(new URL(path, origin), {
			method: 'POST',
			// Without a content type SvelteKit takes the POST for a form from another
			// site and answers 403.
			headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
			redirect: 'error',
			signal
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { outcome: `HTTP ${response.status}` };
		}
		let body;
		try {
			body = await response.json();
		} catch {
			return { outcome: signal.aborted ? 'timed out' : 'invalid JSON' };
		}
		return { outcome: classify(path, body), body };
	} catch {
		return { outcome: signal.aborted ? 'timed out' : 'request failed' };
	}
}

export async function runScheduledJobs(env, options = {}) {
	const {
		log = console.log,
		budgets = PHASE_BUDGETS,
		requestTimeoutMs = 45_000,
		pauseMs = 1000,
		leaderboardPauseMs = LEADERBOARD_PAUSE_MS,
		callCap = 300,
		leaderboardCallCap = LEADERBOARD_CALL_CAP
	} = options;
	const origin = new URL(env.SITE ?? 'https://mrmythical.com');
	const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
	if (
		(origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
		origin.username ||
		origin.password
	)
		throw new Error('Invalid scheduled-jobs SITE');

	const final = [];
	const phases = buildPhases(env);
	for (const { name, paths, secret } of phases) {
		if (!secret) {
			final.push({ name, status: 'skipped (secret missing)' });
			log(`${name}: skipped (secret missing)`);
			continue;
		}
		const deadline = performance.now() + budgets[name];
		const queues = paths.map((path) => ({
			path,
			calls: 0,
			status: 'pending',
			failures: 0,
			transient: 0,
			transientInARow: 0
		}));
		log(`${name}: started with ${queues.length} queues`);
		// One request at a time; each active queue gets a turn before any gets a second turn.
		while (queues.some((queue) => queue.status === 'pending') && performance.now() < deadline) {
			for (const queue of queues) {
				if (queue.status !== 'pending') continue;
				const availableMs = Math.floor(deadline - performance.now());
				if (availableMs <= 0) break;
				queue.calls += 1;
				const timeoutMs = Math.min(requestTimeoutMs, availableMs);
				const { outcome, body } = await requestBatch(origin, queue.path, secret, timeoutMs);
				queue.failures +=
					(Number.isSafeInteger(body?.failed) ? body.failed : 0) +
					(Array.isArray(body?.failedRealms) ? body.failedRealms.length : 0);
				queue.status = outcome;
				queue.lastOutcome = outcome;
				if (outcome === 'timed out' && timeoutMs < requestTimeoutMs) {
					// Cut off by the phase deadline, not by the site: the work is still queued.
					queue.status = 'deferred (phase budget)';
				} else if (isTransient(outcome)) {
					queue.transient += 1;
					queue.transientInARow += 1;
					if (queue.transientInARow < MAX_TRANSIENT_IN_A_ROW) queue.status = 'pending';
				} else {
					queue.transientInARow = 0;
				}
				const retry = isTransient(outcome) && queue.status === 'pending' ? ' (will retry)' : '';
				log(`${queue.path}: batch ${queue.calls}: ${outcome}${retry}${totals(body)}`);
				const cap = isLeaderboardQueue(queue.path) ? leaderboardCallCap : callCap;
				if (outcome === 'pending' && queue.calls >= cap) queue.status = 'deferred (call cap)';
				if (queues.some((entry) => entry.status === 'pending') && performance.now() < deadline) {
					const waitMs = pauseAfter(queue.path, outcome, { pauseMs, leaderboardPauseMs });
					await sleep(Math.min(waitMs, Math.max(0, deadline - performance.now())));
				}
			}
		}

		for (const queue of queues) {
			// A queue whose last call was cut off has not shown it can go on.
			if (queue.status === 'pending' && queue.transientInARow > 0) queue.status = queue.lastOutcome;
			if (queue.status === 'pending') queue.status = 'deferred (phase budget)';
			// A drained cursor can still have skipped realms or API-reported failures.
			if (
				queue.status === 'drained' &&
				queue.failures > 0 &&
				!queue.path.startsWith('/api/collect/scores?')
			)
				queue.status = 'partial';
			final.push({ name, ...queue });
			log(
				`${queue.path}: ${queue.status} after ${queue.calls} calls (${queue.failures} reported failures, ${queue.transient} retried)`
			);
		}
	}
	if (!phases.some((phase) => phase.name === 'players')) {
		final.push({ name: 'players', status: 'skipped (not a player slot)' });
	}
	return final;
}

/** Missing secrets only matter on GitHub, where a run is meant to do all its work. */
const GITHUB_RUNS = new Set(['schedule', 'workflow_dispatch']);

/**
 * Sorts the results into deferrals (expected under a backlog) and failures
 * (anything that should turn the run red). On a scheduled or hand-started
 * GitHub run a phase skipped for a missing secret is a failure: otherwise a
 * deleted or renamed secret gives green runs that do no work at all.
 */
export function summarizeResults(results, eventName) {
	const strict = GITHUB_RUNS.has(eventName ?? '');
	const deferred = results.filter((x) => x.status.startsWith('deferred'));
	const failures = results.filter(
		(x) =>
			!/^(?:drained$|deferred|skipped)/.test(x.status) ||
			(strict && x.status === 'skipped (secret missing)')
	);
	return { deferred, failures };
}

async function main() {
	const results = await runScheduledJobs(process.env);
	const { deferred, failures } = summarizeResults(results, process.env.GITHUB_EVENT_NAME);
	for (const { name, path, status, calls } of [...deferred, ...failures]) {
		console.log(`::warning::${name}: ${path ?? ''} ${status} after ${calls ?? 0} calls`);
	}
	const summary = [
		'## Scheduled jobs',
		'',
		`Drained: ${results.filter((x) => x.status === 'drained').length}; deferred: ${deferred.length}; failed or unverified: ${failures.length}.`,
		'',
		...results.map((x) => `- ${x.path ?? x.name}: ${x.status}`)
	].join('\n');
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
	console.log(summary);
	// A bounded deferral is expected when there is backlog. Fail actual errors or stalls.
	if (failures.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		// Only the error's name and message: no response body or secret reaches here,
		// since fetch errors are caught in requestBatch and the secret is only a header.
		const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
		const hint = /scheduled-jobs SITE|Invalid URL/.test(detail)
			? ' Check the SITE_URL repository variable.'
			: '';
		console.error(`Scheduled jobs runner failed: ${detail}.${hint}`);
		process.exitCode = 1;
	});
}
