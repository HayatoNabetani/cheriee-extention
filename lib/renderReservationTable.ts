import { calcAge } from './mapResponseToKarte';
import type { CherieeScheduleResponse } from './types';

export interface ReservationTableEntry {
  schedule: CherieeScheduleResponse;
  store: string;
  categoryId?: number | null;
}

const esc = (value: unknown): string =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

function jstParts(value: string | undefined): {
  month: number;
  day: number;
  weekday: string;
  time: string;
} | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: get('weekday'),
    time: `${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`,
  };
}

function dateLabel(value: string | undefined): string {
  const p = jstParts(value);
  // 曜日は必ず2行目へ。OSごとのフォント幅による途中改行を防ぐ。
  return p
    ? `<span class="date-day">${p.month}/${p.day}</span><span class="date-weekday">(${esc(p.weekday)})</span>`
    : '';
}

function timeLabel(value: string | undefined): string {
  return jstParts(value)?.time ?? '';
}

function notesOf(schedule: CherieeScheduleResponse): string {
  const detailNames = Array.isArray(schedule.details)
    ? schedule.details
        .map((detail) => detail?.name)
        .filter(
          (name): name is string => typeof name === 'string' && name.length > 0,
        )
    : [];
  return [schedule.animal?.customer?.memo, schedule.memo, ...detailNames]
    .filter(
      (value): value is string =>
        typeof value === 'string' && value.trim().length > 0,
    )
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(' / ');
}

/** 予約表の犬名から丸括弧内の補足を除く。元の予約データは変更しない。 */
function reservationDogName(name: string): string {
  let depth = 0;
  let result = '';
  for (const char of name) {
    if (char === '（' || char === '(') {
      depth++;
    } else if ((char === '）' || char === ')') && depth > 0) {
      depth--;
    } else if (depth === 0) {
      result += char;
    }
  }
  return result.trim();
}

export function renderReservationTable(
  month: string,
  entries: ReservationTableEntry[],
): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const printedAt = new Date();
  const rows = entries
    .slice()
    .sort(
      (a, b) =>
        (a.schedule.startedAt ?? '').localeCompare(b.schedule.startedAt ?? '') ||
        a.store.localeCompare(b.store) ||
        (a.schedule.animal?.name ?? '').localeCompare(
          b.schedule.animal?.name ?? '',
        ),
    )
    .map(({ schedule, store, categoryId }) => {
      const animal = schedule.animal;
      const name = reservationDogName(animal?.name ?? '');
      const breed = animal?.breed ?? '';
      const sex = animal?.sex === 'MALE' ? 'オス' : animal?.sex === 'FEMALE' ? 'メス' : '';
      const age = calcAge(animal?.birthday, printedAt);
      const owner = animal?.customer?.lastName ?? '';
      const canceled = /CANCEL/i.test(schedule.status ?? '');
      const storeClass = categoryId === 54245 || store.includes('二子玉')
        ? 'store-futako'
        : categoryId === 43275 ||
            store.includes('本店') ||
            store.includes('ドッグカレッジ')
          ? 'store-honten'
          : '';
      const notes = notesOf(schedule);
      return `<tr class="${canceled ? 'canceled' : ''}">
        <td class="name ${storeClass}">${esc(name)}${canceled ? '<span class="tag">キャンセル</span>' : ''}</td>
        <td class="breed">${esc(breed)}</td>
        <td class="sex">${esc(sex)}</td>
        <td class="age">${esc(age)}</td>
        <td class="owner">${esc(owner)}</td>
        <td class="date">${dateLabel(schedule.startedAt)}</td>
        <td class="time">${esc(timeLabel(schedule.startedAt))}</td>
        <td class="date">${dateLabel(schedule.endedAt)}</td>
        <td class="time">${esc(timeLabel(schedule.endedAt))}</td>
        <td class="notes">${esc(notes)}</td>
        <td class="room"></td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>${year}年${monthNumber}月 ホテル予約表と送迎</title>
<style>
@page { size: A4 portrait; margin: 12mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html { margin: 0; padding: 0; }
body { width: auto; max-width: 186mm; margin: 0; padding: 0; color: #111; font-family: Meiryo, "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif; line-height: 1.4; }
h1 { margin: 0 0 8px; text-align: center; font-size: 22px; }
.meta { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-bottom: 6px; font-size: 13px; }
.legend { display: inline-block; padding: 2px 8px; border: 1px solid #aaa; border-radius: 3px; }
.store-honten { background-color: #cfe2f3 !important; }
.store-futako { background-color: #f4cccc !important; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10.5pt; }
th, td { border: 0.25mm solid #333; padding: 1.5mm 0.7mm; vertical-align: middle; }
th { background: #ece8f5; font-weight: 700; overflow-wrap: anywhere; }
td.time { text-align: center; font-family: Arial, sans-serif; font-size: 12pt; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
td.date { text-align: center; font-weight: 700; }
td.sex, td.age { text-align: center; white-space: nowrap; }
.date-day { display: block; font-family: Arial, sans-serif; font-size: 12pt; white-space: nowrap; }
.date-weekday { display: block; white-space: nowrap; }
td.name { font-weight: 600; } td.notes { white-space: pre-wrap; }
td.name, td.breed, td.owner, td.notes { overflow-wrap: anywhere; }
td.room { height: 16mm; }
tr { break-inside: avoid; page-break-inside: avoid; } tr.canceled { color: #777; background: #f3f3f3; }
.tag { display: inline-block; margin-left: 4px; padding: 1px 4px; border: 1px solid #999; border-radius: 3px; font-size: 10px; }
thead { display: table-header-group; }
</style></head><body>
<h1>${year}年${monthNumber}月　ホテル予約表と送迎</h1>
<div class="meta"><span class="legend store-honten">本店</span><span class="legend store-futako">二子玉</span><span>全${entries.length}件</span></div>
<table>
<colgroup>
  <col style="width:12%"><col style="width:10%"><col style="width:5%"><col style="width:5.5%"><col style="width:9%">
  <col style="width:8.5%"><col style="width:8.5%"><col style="width:8.5%"><col style="width:8.5%">
  <col style="width:17.5%"><col style="width:7%">
</colgroup>
<thead><tr><th>犬名</th><th>犬種</th><th>性別</th><th>年齢</th><th>飼い主<br>（姓）</th><th>IN日</th><th>IN<br>時間</th><th>OUT日</th><th>OUT<br>時間</th><th>送迎・備考</th><th>部屋<br>番号</th></tr></thead>
<tbody>${rows}</tbody></table></body></html>`;
}
