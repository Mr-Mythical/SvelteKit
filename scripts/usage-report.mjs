// Prints the anonymous usage counters: `npm run usage:report [days]` (default 30).
// Reads DATABASE_USER_URL from the environment or .env.
import postgres from 'postgres';
import { readFileSync, existsSync } from 'node:fs';
import { parseDays } from './usage-report-days.mjs';

if (!process.env.DATABASE_USER_URL && existsSync('.env')) {
	const match = readFileSync('.env', 'utf8').match(/^DATABASE_USER_URL=["']?([^"'\r\n]+)/m);
	if (match) process.env.DATABASE_USER_URL = match[1];
}
if (!process.env.DATABASE_USER_URL) {
	console.error('DATABASE_USER_URL is not set.');
	process.exit(1);
}

// A whole number of days from 1 to 3650; see usage-report-days.mjs.
const days = parseDays(process.argv[2]);
// prepare: false as in the app (src/lib/db/connection.ts): Supabase's transaction pooler
// does not keep named prepared statements between queries.
const sql = postgres(process.env.DATABASE_USER_URL, { max: 1, prepare: false });
// Exactly `days` dates, today included: with 30, today and the 29 days before it.
const since = sql`day > current_date - ${days}::int`;

try {
	const totals = await sql`
		SELECT event, sum(count)::int AS total FROM analytics_daily
		WHERE ${since} GROUP BY event ORDER BY total DESC`;
	const pages = await sql`
		SELECT path, sum(count)::int AS views FROM analytics_daily
		WHERE ${since} AND event = 'pageview' GROUP BY path ORDER BY views DESC LIMIT 20`;
	const outbound = await sql`
		SELECT label AS destination, path AS from_page, sum(count)::int AS clicks FROM analytics_daily
		WHERE ${since} AND event = 'outbound' GROUP BY label, path ORDER BY clicks DESC LIMIT 30`;
	const nextSteps = await sql`
		SELECT label AS destination, path AS from_page, sum(count)::int AS clicks FROM analytics_daily
		WHERE ${since} AND event = 'next_step' GROUP BY label, path ORDER BY clicks DESC LIMIT 30`;
	const arrivals = await sql`
		SELECT label AS source, path AS landing_page, sum(count)::int AS visits FROM analytics_daily
		WHERE ${since} AND event = 'arrival' GROUP BY label, path ORDER BY visits DESC LIMIT 30`;
	const signIns = await sql`
		SELECT label AS button, path AS from_page, sum(count)::int AS clicks FROM analytics_daily
		WHERE ${since} AND event = 'sign_in_click' GROUP BY label, path ORDER BY clicks DESC`;
	const goalSaves = await sql`
		SELECT label AS saved_from, path AS page, sum(count)::int AS goals FROM analytics_daily
		WHERE ${since} AND event = 'goal_saved' GROUP BY label, path ORDER BY goals DESC`;
	const [goals] = await sql`
		SELECT count(*)::int AS goals, count(DISTINCT "userId")::int AS players,
			count(achieved_at)::int AS reached FROM score_goals`;

	console.log(`\nLast ${days} days — events`);
	console.table(totals);
	console.log('Top pages');
	console.table(pages);
	console.log('Outbound clicks (destination, page clicked from)');
	console.table(outbound);
	console.log('Clicks between parts of the site (destination, page clicked from)');
	console.table(nextSteps);
	console.log(
		'Goals saved (from the tracker or after an import; blank before they were told apart)'
	);
	console.table(goalSaves);
	console.log('Visits from addon links (source, landing page)');
	console.table(arrivals);
	console.log('Sign-in button clicks');
	console.table(signIns);
	console.log('Score goals (all time)');
	console.table([goals]);
} finally {
	await sql.end();
}
