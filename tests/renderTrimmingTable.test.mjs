import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const bundle = await build({ entryPoints: ['lib/renderTrimmingTable.ts'], bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.svg': 'text' } });
const { isTrimmingSchedule, renderTrimmingTable } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`,
);
const schedule = (name, startedAt, overrides = {}) => ({
  startedAt,
  category: { id: 43276, category: 'PET_SALON', name: '本店トリミングサロン' },
  animal: { name, sex: 'FEMALE', breed: 'トイ・プードル', customer: { lastName: '吉田' } },
  ...overrides,
});

test('トリミングはカレンダーのIDで判定する', () => {
  assert.equal(isTrimmingSchedule(schedule('なな', '2026-12-28T01:00:00Z')), true);
  assert.equal(isTrimmingSchedule({ category: { id: 54246, category: 'PET_SALON' } }), true);
  assert.equal(isTrimmingSchedule({ category: { id: 54248, category: 'PET_SALON', name: '二子玉セルフ' } }), false);
  assert.equal(isTrimmingSchedule({ category: { id: 43275, category: 'PET_HOTEL' } }), false);
  assert.equal(isTrimmingSchedule({}), false);
});

test('予約日時の順に、名前・性別・犬種・予約日・担当者・空のコメント欄を並べる', () => {
  const html = renderTrimmingTable('2026-12', [
    { schedule: schedule('茶々(高齢)', '2026-12-28T04:30:00Z', { animal: { name: '茶々(高齢)', sex: 'MALE', breed: 'チワワ', customer: { lastName: '佐藤' } } }), staff: '田中' },
    { schedule: schedule('なな', '2026-12-28T00:30:00Z'), staff: '<鈴木>' },
  ]);
  assert.match(html, /<th>名前<\/th><th>性別<\/th><th>犬種<\/th><th>予約日<\/th><th>担当者<\/th><th>コメント<\/th>/);
  assert.ok(html.indexOf('吉田　なな') < html.indexOf('佐藤　茶々'));
  assert.ok(!html.includes('高齢'));
  assert.match(html, /12\/28\(月\) <span class="date-time">09:30</);
  assert.match(html, /13:30/);
  assert.match(html, /<td class="sex">♀<\/td>\s*<td class="breed">トイ・プードル<\/td>/);
  assert.match(html, /&lt;鈴木&gt;/);
  assert.match(html, /<td class="comment"><\/td>/);
  assert.match(html, /全2件/);
});

test('カレンダーごとに表を分ける', () => {
  const html = renderTrimmingTable('2026-12', [
    { schedule: schedule('なな', '2026-12-01T01:00:00Z'), staff: '' },
    { schedule: schedule('ココ', '2026-12-02T01:00:00Z', { category: { id: 54246, category: 'PET_SALON', name: '二子玉トリミングサロン' } }), staff: '' },
  ]);
  assert.equal(html.match(/<section>/g).length, 2);
  assert.match(html, /本店トリミングサロン/);
  assert.match(html, /二子玉トリミングサロン/);
});
