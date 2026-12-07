import { sql } from 'drizzle-orm';
import { getUserDb } from './userDb';
import { analyticsDaily } from './userSchema';
import { dbOperation } from './_helpers';
import { aggregateEvents, type UsageEvent } from '$lib/analytics/events';

/** Add the given events to today's (UTC) counters. */
export function recordUsageEvents(events: UsageEvent[]): Promise<void> {
	return dbOperation('recordUsageEvents', async () => {
		if (events.length === 0) return;
		const day = new Date().toISOString().slice(0, 10);
		const rows = aggregateEvents(events).map((e) => ({ day, ...e }));

		await getUserDb()
			.insert(analyticsDaily)
			.values(rows)
			.onConflictDoUpdate({
				target: [
					analyticsDaily.day,
					analyticsDaily.event,
					analyticsDaily.path,
					analyticsDaily.label
				],
				set: { count: sql`${analyticsDaily.count} + excluded.count` }
			});
	});
}
