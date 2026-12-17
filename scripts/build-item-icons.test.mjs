import assert from 'node:assert/strict';
import test from 'node:test';
import { iconFromTooltip, iconsFile, itemIdsFromArtifacts } from './build-item-icons.mjs';

test('itemIdsFromArtifacts joins season loot and tier set pieces, once each and in order', () => {
	const ids = itemIdsFromArtifacts(
		{ items: [{ itemId: 300 }, { itemId: 100 }, { itemId: 'x' }, { itemId: 1.5 }, {}] },
		{ pieces: { 200: {}, 100: {}, abc: {} } }
	);
	assert.deepEqual(ids, [100, 200, 300]);
	assert.deepEqual(itemIdsFromArtifacts(null, undefined), []);
});

test('iconFromTooltip reads the icon name in lower case, inside a wrapped answer too', () => {
	assert.equal(
		iconFromTooltip('{"name":"Test Helm","icon":"INV_Helm_Test_01"}'),
		'inv_helm_test_01'
	);
	assert.equal(iconFromTooltip('callback({"icon":"inv_ring_01"});'), 'inv_ring_01');
});

test('iconFromTooltip gives null for no icon, a strange name or no JSON', () => {
	assert.equal(iconFromTooltip('{"name":"No Icon"}'), null);
	assert.equal(iconFromTooltip('{"icon":"../evil"}'), null);
	assert.equal(iconFromTooltip('not json'), null);
	assert.equal(iconFromTooltip('{broken'), null);
});

test('iconsFile keys icons by item id in id order', () => {
	const file = iconsFile(
		new Map([
			[20, 'inv_b'],
			[3, 'inv_a']
		]),
		'2026-01-01T00:00:00.000Z'
	);
	assert.equal(file.itemCount, 2);
	assert.deepEqual(Object.keys(file.icons), ['3', '20']);
	assert.equal(file.icons['20'], 'inv_b');
	assert.equal(file.generatedAt, '2026-01-01T00:00:00.000Z');
});

test('the shipped icons file has a plain icon for every season item', async () => {
	const { readFile } = await import('node:fs/promises');
	const read = async (name) =>
		JSON.parse(await readFile(new URL(`../static/gearing/${name}`, import.meta.url), 'utf8'));
	const [seasonLoot, tierSets, shipped] = await Promise.all([
		read('season-loot-v1.json'),
		read('tier-sets-v1.json'),
		read('item-icons-v1.json')
	]);
	const missing = itemIdsFromArtifacts(seasonLoot, tierSets).filter(
		(id) => !/^[a-z0-9_-]+$/.test(shipped.icons[String(id)] ?? '')
	);
	assert.deepEqual(missing, []);
});
