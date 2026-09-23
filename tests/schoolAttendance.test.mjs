import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const bundle = await build({ entryPoints: ['lib/schoolAttendance.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { countSchoolVisits, remainingSchoolTickets, validSchoolOptions, renderSchoolReport } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`,
);
const options = { start: '2026-09-01', end: '2026-09-30' };
const now = Date.parse('2026-09-23T12:00:00+09:00');
const visit = (id, overrides = {}) => ({ id, category: { id: 44590 }, startedAt: '2026-09-10T01:00:00Z', status: 'COMPLETE', animal: { id: 10, name: 'ココ', customer: { lastName: '山田' } }, ...overrides });
const contract = (id, overrides = {}) => ({ id, animalId: 'animal-1', tenantId: 'e1ac2ad2-9c78-4bf8-a2a0-6579878fd8e5', categoryId: 44590, unit: 'TICKET', status: 'AVAILABLE', amount: 99, consumption: 7, startedAt: '2026-07-07T15:00:00Z', expiredAt: '2026-12-31T14:59:59Z', ...overrides });

test('無効契約を除き、提示例の99-7=92を計算する', () => {
  assert.equal(remainingSchoolTickets([
    contract(28338, { categoryId: 43423, status: 'DISABLED', amount: 100, consumption: 0 }),
    contract(28441),
  ], 'animal-1', now), 92);
});

test('有効な2カテゴリを合算し、重複・対象外・期限切れ・開始前を除く', () => {
  assert.equal(remainingSchoolTickets([
    contract(1), contract(1), contract(2, { categoryId: 43423, amount: 10, consumption: 2 }),
    contract(3, { deleted: true }), contract(4, { categoryId: 43275 }),
    contract(5, { expiredAt: '2026-09-01T00:00:00Z' }),
    contract(6, { startedAt: '2026-10-01T00:00:00Z' }),
    contract(7, { animalId: 'another' }), contract(8, { unit: 'MONTH' }),
    contract(9, { tenantId: 'another-store' }),
  ], 'animal-1', now), 100);
  assert.equal(remainingSchoolTickets([], 'animal-1', now), 0);
});

test('不正な残高は0とせずエラーにし、未取得表示も区別する', () => {
  assert.throws(() => remainingSchoolTickets({}, 'animal-1', now));
  assert.throws(() => remainingSchoolTickets([contract(1, { consumption: undefined })], 'animal-1', now));
  const report = countSchoolVisits([visit(1)], options, now);
  assert.ok(renderSchoolReport(report, options).includes('未取得'));
  report.rows[0].remaining = 92;
  report.balanceAsOf = new Date(now).toISOString();
  const html = renderSchoolReport(report, options);
  assert.ok(html.includes('92回'));
  assert.ok(html.includes('月末時点の残高ではありません'));
});

test('カテゴリを分け、予約IDの重複を除き、同名の犬も犬IDで分離する', () => {
  const result = countSchoolVisits([
    visit(1), visit(1), visit(2, { category: { id: 43423 } }),
    visit(3, { animal: { id: 11, name: 'ココ' } }),
    visit(4, { category: { id: 43275 } }),
  ], options, now);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.find(r => r.animalId === '10'), { animalId: '10', name: 'ココ', owner: '山田', school: 1, nursery: 1 });
  assert.equal(result.rows.find(r => r.animalId === '11').school, 1);
});

test('JST境界・未来・キャンセル・削除を除外し、来店済み状態は問わない', () => {
  const schedules = [
    visit(1, { startedAt: '2026-08-31T15:00:00Z' }),
    visit(2, { startedAt: '2026-08-31T14:59:59Z' }),
    visit(3, { status: 'CANCELED' }), visit(4, { status: 'RESERVED' }),
    visit(5, { startedAt: '2026-09-24T00:00:00Z' }),
    visit(6, { deleted: true }),
    visit(7, { startedAt: 'invalid' }),
    visit(8, { status: undefined }),
    visit(9, { status: 'CANCELLED' }),
  ];
  assert.equal(countSchoolVisits(schedules, options, now).rows[0].school, 3);
});

test('犬ID不明を検出し、同名として勝手に統合しない', () => {
  const result = countSchoolVisits([visit(1, { animal: { name: 'ココ' } })], options, now);
  assert.equal(result.unidentified, 1);
  assert.equal(result.rows.length, 0);
});

test('不正な日付・逆転した期間を拒否し、うるう日を許可する', () => {
  assert.equal(validSchoolOptions({ start: '2026-09-01', end: '2026-09-23' }), true);
  assert.equal(validSchoolOptions({ start: '2026-09-01', end: '2026-09-23', mode: 'past' }), true);
  assert.equal(validSchoolOptions({ ...options, start: '2026-02-30' }), false);
  assert.equal(validSchoolOptions({ ...options, start: '2026-10-01' }), false);
  assert.equal(validSchoolOptions({ ...options, start: '2024-02-29' }), true);
});

test('印刷文書は名前をエスケープし、期間と集計条件を明示する', () => {
  const report = countSchoolVisits([visit(1, { animal: { id: 10, name: '<script>alert(1)</script>' } })], options, now);
  const html = renderSchoolReport(report, options);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes(options.start));
  assert.ok(html.includes('キャンセルを除く・来店済みの状態は不問'));
});
