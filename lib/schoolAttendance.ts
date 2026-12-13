import type { CherieeScheduleResponse } from './types';

/** スクール来店回数の対象店舗（ドッグカレッジ）とカレンダー（category.id）。 */
export const SCHOOL_TENANT_ID = 'e1ac2ad2-9c78-4bf8-a2a0-6579878fd8e5';
/** スクール生徒 */
const SCHOOL_CATEGORY_ID = 44590;
/** 学校関係（体験・入学初日） */
const NURSERY_CATEGORY_ID = 43423;
const isSchoolCategory = (id: unknown): boolean =>
  id === SCHOOL_CATEGORY_ID || id === NURSERY_CATEGORY_ID;

export interface SchoolOptions {
  start: string;
  end: string;
}
export interface SchoolRow {
  animalId: string;
  name: string;
  owner: string;
  school: number;
  nursery: number;
  remaining?: number;
}
export interface SchoolReport {
  rows: SchoolRow[];
  unidentified: number;
  balanceAsOf?: string;
}

/** 有効なスクールチケットの現在残高。来店回数からは再減算しない。 */
export function remainingSchoolTickets(data: unknown, animalId: string, now = Date.now()): number {
  if (!Array.isArray(data)) throw new Error('チケット一覧の形式を確認できませんでした。');
  let remaining = 0;
  const seen = new Set<number>();
  for (const value of data) {
    if (!value || typeof value !== 'object') throw new Error('チケット情報の形式を確認できませんでした。');
    const c = value as Record<string, unknown>;
    if (c.deleted === true || c.status !== 'AVAILABLE' || c.unit !== 'TICKET') continue;
    if (!isSchoolCategory(c.categoryId)) continue;
    if (c.animalId !== animalId || c.tenantId !== SCHOOL_TENANT_ID) continue;
    const start = c.startedAt == null ? -Infinity : typeof c.startedAt === 'string' ? Date.parse(c.startedAt) : NaN;
    const end = c.expiredAt == null ? Infinity : typeof c.expiredAt === 'string' ? Date.parse(c.expiredAt) : NaN;
    if (Number.isNaN(start) || Number.isNaN(end)) throw new Error('チケットの有効期間を確認できませんでした。');
    if (start > now || end < now) continue;
    if (typeof c.id !== 'number' || !Number.isFinite(c.id) ||
        typeof c.amount !== 'number' || !Number.isFinite(c.amount) ||
        typeof c.consumption !== 'number' || !Number.isFinite(c.consumption)) {
      throw new Error('チケットの残り回数を確認できませんでした。');
    }
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    remaining += c.amount - c.consumption;
  }
  return remaining;
}
export interface SchoolRequest {
  source: 'cheriee-karte';
  type: 'school-request';
  requestId: string;
  // 更新前のMAINスクリプトはmode必須。再読み込み前でも来店済み不問で動作させる。
  options: SchoolOptions & { mode: 'past' };
}
export interface SchoolResult {
  source: 'cheriee-karte';
  type: 'school-result';
  requestId: string;
  report?: SchoolReport;
  error?: string;
}

export function validSchoolOptions(value: unknown): value is SchoolOptions {
  if (!value || typeof value !== 'object') return false;
  const o = value as SchoolOptions;
  const validDate = (s: unknown): s is string =>
    typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  return validDate(o.start) && validDate(o.end) && o.start <= o.end;
}

/** 1予約=1回。犬IDで集計し、同名の別の犬を混同しない。 */
export function countSchoolVisits(
  schedules: CherieeScheduleResponse[], options: SchoolOptions, now = Date.now(),
): SchoolReport {
  const start = Date.parse(`${options.start}T00:00:00+09:00`);
  const end = Date.parse(`${options.end}T23:59:59.999+09:00`);
  const rows = new Map<string, SchoolRow>();
  const seen = new Set<number>();
  let unidentified = 0;
  for (const s of schedules) {
    const category = s.category?.id;
    if (!isSchoolCategory(category)) continue;
    if (s.id == null || seen.has(s.id)) continue;
    seen.add(s.id);
    const time = Date.parse(s.startedAt ?? '');
    if (!Number.isFinite(time) || time < start || time > end || time > now) continue;
    if (s.deleted === true || /CANCEL/i.test(s.status ?? '')) continue;
    const id = s.animal?.id ?? s.animalId;
    if ((typeof id !== 'number' && typeof id !== 'string') || String(id) === '') {
      unidentified++;
      continue;
    }
    const key = String(id);
    let row = rows.get(key);
    if (!row) {
      row = {
        animalId: key, name: s.animal?.name ?? '',
        owner: [s.animal?.customer?.lastName, s.animal?.customer?.firstName].filter(Boolean).join(' '),
        school: 0, nursery: 0,
      };
      rows.set(key, row);
    }
    if (category === SCHOOL_CATEGORY_ID) row.school++;
    else row.nursery++;
  }
  return { rows: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.owner.localeCompare(b.owner, 'ja')), unidentified };
}

const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function renderSchoolReport(report: SchoolReport, options: SchoolOptions): string {
  const total = report.rows.reduce((sum, r) => sum + r.school + r.nursery, 0);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>スクール来店回数</title><style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 Meiryo, sans-serif; color: #111; }
  h1 { font-size: 22px; } table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #555; padding: 8px; overflow-wrap: anywhere; }
  th { background: #e5f2e9; } td.count { text-align: right; font-weight: bold; }
  thead { display: table-header-group; } tr { break-inside: avoid; }
  </style></head><body><h1>スクール来店回数</h1>
  <p>${esc(options.start)} 〜 ${esc(options.end)}<br>過去の予約（キャンセルを除く・来店済みの状態は不問） ／ 1予約を1回として集計</p>
  <p>残り回数は${report.balanceAsOf ? esc(new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(report.balanceAsOf))) : '取得時点'}現在の有効チケット残高です（月末時点の残高ではありません）。複数の有効チケットは合算します。</p>
  <table><thead><tr><th>犬名</th><th>飼い主名</th><th>合計回数</th><th>残り回数</th></tr></thead><tbody>
  ${report.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.owner)}</td><td class="count">${r.school + r.nursery}回</td><td class="count">${typeof r.remaining === 'number' ? `${r.remaining}回` : '未取得'}</td></tr>`).join('')}
  <tr><th colspan="2">合計（${report.rows.length}人）</th><td class="count">${total}回</td><td>—</td></tr>
  </tbody></table></body></html>`;
}
