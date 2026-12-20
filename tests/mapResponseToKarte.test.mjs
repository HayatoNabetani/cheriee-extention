import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const bundle = await build({ entryPoints: ['lib/mapResponseToKarte.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { mapResponseToKarte } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`,
);
const categoryOf = (category) => mapResponseToKarte({ category }).category;

test('区分は種別ではなくカレンダーIDで決める', () => {
  assert.equal(categoryOf({ id: 43275, category: 'PET_HOTEL', name: '本店ペットホテル' }), 'ホテル');
  assert.equal(categoryOf({ id: 54245, category: 'PET_HOTEL', name: '二子玉ペットホテル' }), 'ホテル');
  assert.equal(categoryOf({ id: 43276, category: 'PET_SALON', name: '本店トリミングサロン' }), 'トリミング');
  assert.equal(categoryOf({ id: 54246, category: 'PET_SALON', name: '二子玉トリミングサロン' }), 'トリミング');
  assert.equal(categoryOf({ id: 48944, category: 'PET_HOTEL', name: '学科' }), 'その他');
  assert.equal(categoryOf({ id: 54248, category: 'PET_SALON', name: '二子玉セルフ' }), 'その他');
  assert.equal(categoryOf(undefined), '');
});
