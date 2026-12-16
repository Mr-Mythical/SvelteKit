import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DAYS, MAX_DAYS, parseDays } from './usage-report-days.mjs';

test('no argument, a blank one or a non-number gives the default', () => {
	assert.equal(parseDays(undefined), DEFAULT_DAYS);
	assert.equal(parseDays(''), DEFAULT_DAYS);
	assert.equal(parseDays('  '), DEFAULT_DAYS);
	assert.equal(parseDays('week'), DEFAULT_DAYS);
	assert.equal(parseDays('Infinity'), DEFAULT_DAYS);
});

test('a whole number is used as given', () => {
	assert.equal(parseDays('7'), 7);
	assert.equal(parseDays('90'), 90);
});

test('a fraction is rounded down, so the int cast cannot fail', () => {
	assert.equal(parseDays('7.5'), 7);
});

test('small and non-positive values become one day, not the default', () => {
	assert.equal(parseDays('0.5'), 1);
	assert.equal(parseDays('0'), 1);
	assert.equal(parseDays('-3'), 1);
});

test('a huge value is capped so it cannot overflow the int cast', () => {
	assert.equal(parseDays('1e12'), MAX_DAYS);
});
