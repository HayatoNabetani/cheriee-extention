import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const bundle = await build({ entryPoints: ['lib/mergeFamilyKartes.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { mergeFamilyKartes } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`,
);
const karte = (animalName, overrides = {}) => ({
  categoryId: 54245, ownerLastName: '吉田', animalName, breed: 'トイ・プードル', sexMark: '♀', age: '3歳',
  startDate: '2026/12/28', inTime: '10:30', endDate: '2027/01/02', outTime: '16:30',
  code: animalName, paid: '未', amount: '1,000', details: ['1泊'], medicine: '無', other: '送迎', memo: '', canceled: false,
  ...overrides,
});

test('同じ姓・同じ日時の予約を1枚にまとめ、違う内容は犬名を付けて並べる', () => {
  const sheets = mergeFamilyKartes([
    karte('なな（PT)', { memo: '共通', ownerLastName: '吉田(帰り送迎)' }),
    karte('ココ', { ownerLastName: '佐藤' }),
    karte('茶々(高齢料金)', { breed: 'チワワ', sexMark: '♂', medicine: '有', memo: '食が細い', details: ['2泊'] }),
  ]);
  assert.equal(sheets.length, 2);
  const [{ karte: family, sexMarks, sources }, other] = sheets;
  assert.deepEqual(sources, [0, 2]);
  assert.equal(family.ownerLastName, '吉田');
  assert.equal(family.animalName, 'なな・茶々');
  assert.equal(family.breed, 'トイ・プードル・チワワ');
  assert.deepEqual(sexMarks, ['♀', '♂']);
  assert.equal(family.medicine, '有');
  assert.equal(family.other, '送迎');
  assert.equal(family.memo, 'お薬あり：茶々\nなな：共通\n茶々：食が細い');
  assert.deepEqual(family.details, ['なな：1泊', '茶々：2泊']);
  assert.equal(other.karte.animalName, 'ココ');
});

test('時刻・店舗・キャンセル状態が違う予約や、姓が空の予約はまとめない', () => {
  assert.equal(mergeFamilyKartes([
    karte('なな'), karte('茶々', { inTime: '15:00' }), karte('もも', { outTime: '18:00' }),
    karte('くり', { categoryId: 43275 }), karte('まる', { canceled: true }),
    karte('A', { ownerLastName: '' }), karte('B', { ownerLastName: '' }),
  ]).length, 7);
});
