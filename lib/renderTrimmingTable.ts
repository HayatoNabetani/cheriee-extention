import { esc } from './renderKarte';
import { jstParts, withoutParentheses } from './renderReservationTable';
import type { CherieeScheduleResponse } from './types';

export interface TrimmingRow {
  schedule: CherieeScheduleResponse;
  /** 担当者の印字名（解決できなければ空） */
  staff: string;
}

/** トリミングの予約か（カレンダーの種別で判定）。 */
export function isTrimmingSchedule(schedule: CherieeScheduleResponse): boolean {
  return /GROOMING|TRIMMING/i.test(schedule.category?.category ?? '');
}

function renderRow({ schedule, staff }: TrimmingRow): string {
  const animal = schedule.animal;
  const name = [animal?.customer?.lastName, animal?.name]
    .map((value) => withoutParentheses(value ?? ''))
    .filter(Boolean)
    .join('　');
  const sex = animal?.sex === 'MALE' ? '♂' : animal?.sex === 'FEMALE' ? '♀' : '';
  const start = jstParts(schedule.startedAt);
  const date = start
    ? `<span class="date-day">${start.month}/${start.day}(${esc(start.weekday)})</span><span class="date-time">${esc(start.time)}</span>`
    : '';
  return `<tr>
        <td class="name">${esc(name)}</td>
        <td class="sex">${sex}</td>
        <td class="breed">${esc(animal?.breed ?? '')}</td>
        <td class="date">${date}</td>
        <td class="staff">${esc(staff)}</td>
        <td class="comment"></td>
      </tr>`;
}

/**
 * 月間の「トリミング予約表」。カレンダー（category.name）ごとに表を分け、
 * 予約日時の順に並べる。コメント欄は印刷後に書き込む空欄。
 */
export function renderTrimmingTable(month: string, rows: TrimmingRow[]): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const heading = `${year}年${monthNumber}月　トリミング予約表`;
  const groups = new Map<string, TrimmingRow[]>();
  for (const row of rows) {
    const label = row.schedule.category?.name ?? '';
    groups.set(label, [...(groups.get(label) ?? []), row]);
  }
  const sections = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, group]) => {
      const body = group
        .slice()
        .sort(
          (a, b) =>
            (a.schedule.startedAt ?? '').localeCompare(b.schedule.startedAt ?? '') ||
            (a.schedule.animal?.name ?? '').localeCompare(b.schedule.animal?.name ?? ''),
        )
        .map(renderRow)
        .join('');
      return `<section>
<h1>${heading}</h1>
<div class="meta">${label ? `<span class="store">${esc(label)}</span>` : ''}<span>全${group.length}件</span></div>
<table>
<colgroup>
  <col style="width:22%"><col style="width:6%"><col style="width:17%"><col style="width:13%"><col style="width:12%"><col style="width:30%">
</colgroup>
<thead><tr><th>名前</th><th>性別</th><th>犬種</th><th>予約日</th><th>担当者</th><th>コメント</th></tr></thead>
<tbody>${body}</tbody></table>
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>${esc(heading)}</title>
<style>
@page { size: A4 portrait; margin: 12mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html { margin: 0; padding: 0; }
body { width: auto; max-width: 186mm; margin: 0; padding: 0; color: #111; font-family: Meiryo, "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif; line-height: 1.4; }
section + section { break-before: page; }
h1 { margin: 0 0 8px; text-align: center; font-size: 22px; }
.meta { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-bottom: 6px; font-size: 13px; }
.store { padding: 2px 8px; border: 1px solid #aaa; border-radius: 3px; font-weight: 700; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10.5pt; }
th, td { border: 0.25mm solid #333; padding: 1.5mm 1mm; vertical-align: middle; }
th { background: #ece8f5; font-weight: 700; }
td { height: 14mm; }
td.name { font-weight: 600; }
td.name, td.breed, td.staff { overflow-wrap: anywhere; }
td.sex, td.date, td.staff { text-align: center; }
td.date { font-weight: 700; }
.date-day, .date-time { display: block; white-space: nowrap; }
.date-time { font-family: Arial, sans-serif; font-size: 12pt; font-variant-numeric: tabular-nums; }
tr { break-inside: avoid; page-break-inside: avoid; }
thead { display: table-header-group; }
</style></head><body>
${sections}
</body></html>`;
}
