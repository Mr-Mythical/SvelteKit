import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
	PLAYER_SCHEDULE,
	pauseAfter,
	runScheduledJobs,
	summarizeResults
} from './run-scheduled-jobs.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('./run-scheduled-jobs.mjs', import.meta.url));
const workflow = await readFile(
	new URL('../.github/workflows/scheduled-jobs.yml', import.meta.url),
	'utf8'
);
// The workflow's schedules, as GitHub passes them back in github.event.schedule.
const workflowCrons = [...workflow.matchAll(/^\s*- cron: '([^']+)'\s*$/gm)].map((m) => m[1]);
const playerCron = PLAYER_SCHEDULE;
const guildCron = workflowCrons.find((cron) => cron !== PLAYER_SCHEDULE);
const options = {
	log() {},
	budgets: { guilds: 5000, discord: 5000, players: 5000 },
	pauseMs: 0,
	leaderboardPauseMs: 0
};

async function fixture(t, respond) {
	const seen = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const hit = {
			path: url.pathname,
			region: url.searchParams.get('region'),
			method: req.method,
			auth: req.headers.authorization,
			contentType: req.headers['content-type'],
			limit: url.searchParams.get('limit'),
			boards: url.searchParams.get('boards')
		};
		const count =
			seen.filter((previous) => previous.path === hit.path && previous.region === hit.region)
				.length + 1;
		seen.push(hit);
		inFlight += 1;
		maxInFlight = Math.max(maxInFlight, inFlight);
		res.once('close', () => {
			inFlight -= 1;
		});
		respond(res, hit, count);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(
		() =>
			new Promise((resolve) => {
				server.close(resolve);
				server.closeAllConnections();
			})
	);
	return {
		seen,
		maxInFlight: () => maxInFlight,
		env: {
			SITE: `http://127.0.0.1:${server.address().port}`,
			COLLECTOR_SECRET: 'mock-collector',
			DISCORD_CRON_SECRET: 'mock-discord',
			GITHUB_EVENT_NAME: 'schedule',
			TRIGGERING_CRON: playerCron
		}
	};
}

function json(res, body) {
	res.setHeader('content-type', 'application/json');
	res.end(JSON.stringify(body));
}

test('the player slot cron is one of the workflow schedules, so player collection runs', () => {
	assert.ok(
		workflowCrons.includes(PLAYER_SCHEDULE),
		`workflow crons: ${workflowCrons.join(' | ')}`
	);
	assert.ok(guildCron, 'the workflow also has an hourly guild and Discord schedule');
});

test('round-robin makes all regions progress and uses the cron that triggered the run', async (t) => {
	const f = await fixture(t, (res, { path, region }) => {
		if (path.endsWith('/scores')) {
			return json(res, { status: 'drained', remaining: false, checked: 1, found: 1, failed: 0 });
		}
		json(res, { remaining: path.endsWith('/guilds') && region === 'us' });
	});
	const results = await runScheduledJobs(f.env, { ...options, callCap: 2 });
	const guilds = f.seen.filter((x) => x.path.endsWith('/guilds'));
	assert.deepEqual(
		guilds.map((x) => x.region),
		['us', 'eu', 'kr', 'tw', 'us']
	);
	assert.equal(
		results.find((x) => x.path?.endsWith('/guilds?region=us')).status,
		'deferred (call cap)'
	);
	assert.equal(f.seen.filter((x) => x.path.endsWith('/scores')).length, 4);
	assert.ok(f.seen.filter((x) => x.path.endsWith('/scores')).every((x) => x.limit === '5'));
	assert.ok(f.seen.every((x) => x.method === 'POST'));
	assert.ok(
		f.seen.every(
			(x) =>
				x.contentType === 'application/json' &&
				x.auth === (x.path.includes('/discord/') ? 'Bearer mock-discord' : 'Bearer mock-collector')
		)
	);
	assert.equal(f.maxInFlight(), 1);
	f.seen.length = 0;
	await runScheduledJobs({ ...f.env, TRIGGERING_CRON: guildCron }, { ...options, callCap: 1 });
	assert.equal(
		f.seen.some((x) => x.path.endsWith('/scores')),
		false
	);
	f.seen.length = 0;
	await runScheduledJobs(
		{ ...f.env, GITHUB_EVENT_NAME: 'workflow_dispatch', TRIGGERING_CRON: '' },
		{ ...options, callCap: 1 }
	);
	assert.equal(f.seen.filter((x) => x.path.endsWith('/scores')).length, 4);
});

test('leaderboard queues ask for 2 boards a call and only their own higher cap stops them', async (t) => {
	const f = await fixture(t, (res, { path }, count) => {
		if (path.endsWith('/scores')) {
			return json(res, { status: 'drained', remaining: false, checked: 1, found: 1, failed: 0 });
		}
		if (path.endsWith('/leaderboards')) return json(res, { remaining: count < 4, boards: 2 });
		json(res, { remaining: path.endsWith('/guilds') });
	});
	const results = await runScheduledJobs(f.env, { ...options, callCap: 2 });
	const leaderboards = f.seen.filter((x) => x.path.endsWith('/leaderboards'));
	assert.ok(leaderboards.length > 0);
	assert.ok(leaderboards.every((x) => x.boards === '2'));
	// The general cap ends the guild queues but not the leaderboard ones.
	assert.equal(
		results.find((x) => x.path?.endsWith('/guilds?region=us')).status,
		'deferred (call cap)'
	);
	const us = results.find((x) => x.path === '/api/collect/leaderboards?region=us&boards=2');
	assert.equal(us.status, 'drained');
	assert.equal(us.calls, 4);

	f.seen.length = 0;
	const capped = await runScheduledJobs(f.env, { ...options, callCap: 2, leaderboardCallCap: 3 });
	const usCapped = capped.find((x) => x.path === '/api/collect/leaderboards?region=us&boards=2');
	assert.equal(usCapped.status, 'deferred (call cap)');
	assert.equal(usCapped.calls, 3);
});

test('only a leaderboard call that left work gets the shorter pause', () => {
	const pauses = { pauseMs: 1000, leaderboardPauseMs: 200 };
	const board = '/api/collect/leaderboards?region=us&boards=2';
	assert.equal(pauseAfter(board, 'pending', pauses), 200);
	assert.equal(pauseAfter(board, 'drained', pauses), 1000);
	assert.equal(pauseAfter(board, 'HTTP 503', pauses), 1000);
	assert.equal(pauseAfter('/api/collect/scores?region=us&limit=5', 'pending', pauses), 1000);
	assert.equal(pauseAfter('/api/collect/guilds?region=us', 'pending', pauses), 1000);
});

test('a stalled, invalid, timed-out, legacy, or failed queue is never reported as drained', async (t) => {
	const f = await fixture(t, (res, { path, region }) => {
		if (path.endsWith('/guilds') && region === 'us') return; // Force this request to time out.
		if (path.endsWith('/guilds') && region === 'eu') return res.end('not json');
		if (path.endsWith('/guilds') && region === 'kr') {
			res.statusCode = 503;
			return res.end('private body should not be logged');
		}
		if (path.endsWith('/scores') && region === 'us')
			return json(res, { remaining: true, status: 'stalled', checked: 0, failed: 5 });
		if (path.endsWith('/scores') && region === 'eu')
			return json(res, { remaining: false, checked: 0 });
		if (path.endsWith('/scores')) return json(res, { remaining: false, status: 'drained' });
		if (path.endsWith('/leaderboards') && region === 'kr')
			return json(res, { remaining: false, failedRealms: [42] });
		json(res, { remaining: false });
	});
	const logs = [];
	const results = await runScheduledJobs(f.env, {
		...options,
		log: (line) => logs.push(line),
		requestTimeoutMs: 300
	});
	const status = (path) => results.find((x) => x.path?.endsWith(path))?.status;
	assert.equal(status('/guilds?region=us'), 'timed out');
	assert.equal(status('/guilds?region=eu'), 'invalid JSON');
	assert.equal(status('/guilds?region=kr'), 'HTTP 503');
	assert.equal(status('/guilds?region=tw'), 'drained');
	assert.equal(status('/scores?region=us&limit=5'), 'stalled');
	assert.equal(status('/scores?region=eu&limit=5'), 'unverified score response');
	assert.equal(status('/leaderboards?region=kr&boards=2'), 'partial');
	assert.equal(status('/scores?region=tw&limit=5'), 'drained');
	assert.equal(f.seen.filter((x) => x.path.endsWith('/scores') && x.region === 'us').length, 1);
	assert.ok(
		!logs.some((x) => x.includes('mock-') || x.includes('private body') || x.includes('42'))
	);
});

test('an exhausted guild budget leaves time for players', async (t) => {
	const f = await fixture(t, (res, { path }) => {
		if (path.endsWith('/guilds')) return;
		if (path.endsWith('/scores')) return json(res, { remaining: false, status: 'drained' });
		json(res, { remaining: false });
	});
	const results = await runScheduledJobs(f.env, {
		...options,
		budgets: { ...options.budgets, guilds: 75 },
		requestTimeoutMs: 1000
	});
	assert.ok(
		results.some(
			(x) => x.path?.endsWith('/guilds?region=tw') && x.status === 'deferred (phase budget)'
		)
	);
	assert.equal(f.seen.filter((x) => x.path.endsWith('/scores')).length, 4);
});

test('CLI reports errors via exit code and its summary without logging response bodies', async (t) => {
	const f = await fixture(t, (res, { region }) => {
		if (region === 'us') {
			res.statusCode = 503;
			return res.end('private server detail');
		}
		json(res, { remaining: false });
	});
	const dir = await mkdtemp(join(tmpdir(), 'scheduled-jobs-test-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const summary = join(dir, 'summary');
	const env = {
		...process.env,
		...f.env,
		DISCORD_CRON_SECRET: '',
		TRIGGERING_CRON: guildCron,
		GITHUB_STEP_SUMMARY: summary
	};
	await assert.rejects(exec(process.execPath, [cli], { env, timeout: 15_000 }), (err) => {
		assert.equal(err.code, 1);
		// The 503 and, on a scheduled run, the Discord phase skipped for its missing secret.
		assert.match(err.stdout, /Drained: 3; deferred: 0; failed or unverified: 2/);
		assert.match(err.stdout, /::warning::discord: {2}skipped \(secret missing\)/);
		assert.doesNotMatch(err.stdout, /private server detail|mock-collector/);
		return true;
	});
	assert.match(await readFile(summary, 'utf8'), /HTTP 503/);
	// us is asked three times in a row before its 503 counts.
	assert.equal(f.seen.length, 6);
});

test('a call cut off once is tried again and the queue goes on', async (t) => {
	const f = await fixture(t, (res, { path, region }, count) => {
		if (path.endsWith('/leaderboards') && region === 'kr' && count === 1) return; // Times out.
		if (path.endsWith('/leaderboards') && region === 'tw' && count < 3) {
			res.statusCode = 502;
			return res.end();
		}
		if (path.endsWith('/scores')) return json(res, { remaining: false, status: 'drained' });
		json(res, { remaining: false });
	});
	const logs = [];
	const results = await runScheduledJobs(f.env, {
		...options,
		log: (line) => logs.push(line),
		requestTimeoutMs: 300
	});
	const queue = (path) => results.find((x) => x.path?.endsWith(path));
	assert.equal(queue('/leaderboards?region=kr&boards=2').status, 'drained');
	assert.equal(queue('/leaderboards?region=kr&boards=2').transient, 1);
	assert.equal(queue('/leaderboards?region=tw&boards=2').status, 'drained');
	assert.equal(queue('/leaderboards?region=tw&boards=2').calls, 3);
	assert.ok(logs.some((x) => x.includes('timed out (will retry)')));
});

test('a call cut off by the phase deadline is a deferral, not a failure', async (t) => {
	const f = await fixture(t, (res, { path }) => {
		if (path.endsWith('/guilds')) return; // Never answers.
		if (path.endsWith('/scores')) return json(res, { remaining: false, status: 'drained' });
		json(res, { remaining: false });
	});
	const results = await runScheduledJobs(f.env, {
		...options,
		budgets: { ...options.budgets, guilds: 150 },
		requestTimeoutMs: 5000
	});
	const guilds = results.filter((x) => x.name === 'guilds');
	assert.ok(guilds.every((x) => x.status === 'deferred (phase budget)'));
});

test('a missing secret fails a scheduled or hand-started run, but not a local one', () => {
	const results = [
		{ name: 'guilds', path: '/api/collect/guilds?region=us', status: 'drained' },
		{ name: 'discord', status: 'skipped (secret missing)' },
		{ name: 'players', status: 'skipped (not a player slot)' },
		{ name: 'guilds', path: '/api/collect/guilds?region=eu', status: 'deferred (call cap)' }
	];
	for (const event of ['schedule', 'workflow_dispatch']) {
		const { deferred, failures } = summarizeResults(results, event);
		assert.deepEqual(
			failures.map((x) => x.name),
			['discord'],
			event
		);
		assert.equal(deferred.length, 1);
	}
	// Run by hand on a computer, a phase without its secret is left out on purpose.
	for (const event of [undefined, 'push', 'pull_request']) {
		assert.deepEqual(summarizeResults(results, event).failures, [], String(event));
	}
});

test('a runner crash names the error instead of always blaming SITE', async () => {
	await assert.rejects(
		exec(process.execPath, [cli], {
			env: { ...process.env, SITE: 'http://example.com', GITHUB_STEP_SUMMARY: '' },
			timeout: 15_000
		}),
		(err) => {
			assert.equal(err.code, 1);
			assert.match(err.stderr, /Scheduled jobs runner failed: Error: Invalid scheduled-jobs SITE/);
			assert.match(err.stderr, /SITE_URL/);
			return true;
		}
	);
	await assert.rejects(
		exec(process.execPath, [cli], {
			env: { ...process.env, SITE: 'not a url', GITHUB_STEP_SUMMARY: '' },
			timeout: 15_000
		}),
		(err) => {
			assert.match(err.stderr, /Scheduled jobs runner failed: TypeError: Invalid URL/);
			return true;
		}
	);
});
