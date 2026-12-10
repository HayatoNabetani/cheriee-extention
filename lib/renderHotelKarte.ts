import type { Karte } from './mapResponseToKarte';
import { esc } from './renderKarte';
import template from './print-templates/hotel-karte.svg?raw';

// 左半分の版面を原寸で切り出したPDF座標（左上原点、単位pt）。
const CROP_LEFT = 31.8;
const CROP_TOP = 16;
const WIDTH = 377;
const HEIGHT = 563.6;
const MM_PER_PT = 25.4 / 72;
const LINE_HEIGHT = 1.2;
const DETAILS_WIDTH = 237;
const DETAILS_HEIGHT = 35;
export const HOTEL_KARTE_WIDTH_MM = WIDTH * MM_PER_PT;
export const HOTEL_KARTE_HEIGHT_MM = HEIGHT * MM_PER_PT;

// 罫線と文字は原本のベクター。印刷文書内で定義を1回だけ読み込む。
export const HOTEL_KARTE_TEMPLATE = template
  .replace(/<svg[^>]*>/, `<svg width="0" height="0" class="hotel-karte-template" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><symbol id="hotel-karte-template" viewBox="0 0 ${WIDTH} ${HEIGHT}">`)
  .replace('</svg>', '</symbol></svg>');

export const HOTEL_KARTE_STYLES = `
  .hotel-karte-template { position: absolute; }
  .hotel-karte {
    position: relative; width: ${WIDTH}pt; height: ${HEIGHT}pt;
    color: #000; background: #fff;
    font-family: "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, sans-serif;
  }
  .hotel-karte-original { position: absolute; inset: 0; width: 100%; height: 100%; }
  .hotel-karte-field {
    position: absolute; display: flex; align-items: center; overflow: hidden;
    line-height: ${LINE_HEIGHT};
  }
  .hotel-karte-field > span {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--lines);
    width: 100%; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .hotel-karte-field.center { text-align: center; }
  .hotel-karte-field.notes { align-items: flex-start; }
  .hotel-karte-mark {
    position: absolute; box-sizing: border-box; border: .85pt solid currentColor;
    border-radius: 50%;
  }
`;

function estimateLineWidths(value: string): number[] {
  return value.split(/\r\n|\n|\r/).map((line) =>
    Array.from(line).reduce((sum, char) => sum + (/^[\x20-\x7e]$/.test(char) ? 0.76 : 1), 0),
  );
}

function estimateHeight(lineWidths: number[], width: number, fontSize: number): number {
  const lines = lineWidths.reduce((sum, length) =>
    sum + Math.max(1, Math.ceil(length * fontSize / width)), 0,
  );
  return lines * fontSize * LINE_HEIGHT;
}

// 予約内容の長さに合わせて縮め、印刷時も元の欄内で折り返す。
function fieldFontSize(value: string, width: number, height: number, max: number): number {
  const lineWidths = estimateLineWidths(value);
  let size = max;
  while (size > 6 && estimateHeight(lineWidths, width, size) > height) {
    size -= 0.5;
  }
  return size;
}

function bounds(left: number, top: number, width: number, height: number): string {
  return `left:${left - CROP_LEFT}pt;top:${top - CROP_TOP}pt;width:${width}pt;height:${height}pt`;
}

function field(
  value: string,
  left: number,
  top: number,
  width: number,
  height: number,
  fontSize: number,
  align: 'center' | 'notes' | '' = '',
): string {
  if (!value) return '';
  const size = fieldFontSize(value, width, height, fontSize);
  const lines = Math.floor(height / (size * LINE_HEIGHT));
  return `<div class="hotel-karte-field ${align}" style="${bounds(left, top, width, height)};font-size:${size}pt;--lines:${lines}"><span>${esc(value)}</span></div>`;
}

function mark(label: string, left: number, top: number, width: number, height: number): string {
  return `<span class="hotel-karte-mark" role="img" aria-label="${esc(label)}" style="${bounds(left, top, width, height)}"></span>`;
}

export function renderHotelKarte(karte: Karte, name: string): string {
  const [, inMonth = '', inDay = ''] = (karte.startDate ?? '').split('/');
  const [, outMonth = '', outDay = ''] = (karte.endDate ?? '').split('/');
  const [, nights = '', days = ''] = /^(\d+)泊(\d+)日$/.exec(karte.stay) ?? [];
  const details = karte.details.join(' ／ ');
  const detailsInNotes = estimateHeight(estimateLineWidths(details), DETAILS_WIDTH, 8) > DETAILS_HEIGHT;
  const notes = [
    karte.canceled ? 'キャンセル' : '',
    detailsInNotes ? `内容：${details}` : '',
    karte.other,
    karte.memo,
  ].filter(Boolean).join('\n');

  return `<section class="hotel-karte" aria-label="ご予約カルテ">
    <svg class="hotel-karte-original" viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true"><use href="#hotel-karte-template" width="${WIDTH}" height="${HEIGHT}"/></svg>
    ${mark('ホテル', 89, 49, 44, 19)}
    ${field(karte.staff, 301, 56, 50, 15, 9)}
    ${field(karte.receivedDate, 356, 56, 49, 15, 9)}
    ${field(name, 92, 85, 172, 34, 18)}
    ${field(karte.breed, 275, 85, 76, 34, 10)}
    ${karte.sexMark === '♂' ? mark('♂', 362, 93, 16, 17) : ''}
    ${karte.sexMark === '♀' ? mark('♀', 382.5, 93, 16, 17) : ''}
    ${field(inMonth, 96, 129, 30, 22, 10, 'center')}
    ${field(inDay, 130, 129, 27, 22, 10, 'center')}
    ${field(karte.inWeekday ?? '', 161, 129, 19, 22, 10, 'center')}
    ${field(outMonth, 221, 129, 26, 22, 10, 'center')}
    ${field(outDay, 253, 129, 34, 22, 10, 'center')}
    ${field(karte.outWeekday ?? '', 292, 129, 19, 22, 10, 'center')}
    ${field(nights, 317, 129, 33, 22, 10, 'center')}
    ${field(days, 361, 129, 27, 22, 10, 'center')}
    ${field(karte.inTime, 140, 160, 99, 35, 15, 'center')}
    ${field(karte.outTime, 303, 160, 100, 35, 15, 'center')}
    ${karte.paid === '済' ? mark('会計済', 102, 197.5, 18, 17) : ''}
    ${karte.paid === '未' ? mark('会計未', 102, 216.5, 18, 17) : ''}
    ${field(karte.amount, 211, 198, 193, 35, 13)}
    ${field(detailsInNotes ? '備考参照' : details, 166, 236, DETAILS_WIDTH, DETAILS_HEIGHT, 9)}
    ${karte.medicine === '有' ? mark('お薬有', 133, 320, 19, 18) : ''}
    ${karte.medicine === '無' ? mark('お薬無', 101, 320, 19, 18) : ''}
    ${field(notes, 36, 406, 368, 170, 10, 'notes')}
  </section>`;
}
