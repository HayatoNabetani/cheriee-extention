import type { Karte } from './mapResponseToKarte';
import { esc } from './renderKarte';

// 名札 小B5 の A1:F15（印刷倍率 110%）と、横長名札 空の A2:H4（94%）。
export const HOTEL_NAME_TAG_SIZE = { width: 111.76, height: 88.19 };
export const WIDE_HOTEL_NAME_TAG_SIZE = { width: 186.53, height: 78.29 };

export const HOTEL_NAME_TAG_STYLES = `
  .hotel-name-tag,
  .wide-hotel-name-tag {
    display: grid;
    align-items: stretch;
    box-sizing: border-box;
    background: #fff;
    color: #000;
    line-height: 1.1;
  }
  .hotel-name-tag {
    width: ${HOTEL_NAME_TAG_SIZE.width}mm;
    height: ${HOTEL_NAME_TAG_SIZE.height}mm;
    grid-template-rows: 36.67mm 25.61mm 1fr;
    border: 0.6mm solid #000;
    font: 15.4pt/1.1 "BIZ UDP明朝 Medium", "Hiragino Mincho ProN", "Yu Mincho", serif;
  }
  .name-tag-header {
    display: grid;
    grid-template-columns: 1fr 5fr;
    align-items: stretch;
    border-bottom: 0.25mm solid #000;
  }
  .name-tag-label {
    display: grid;
    place-items: center;
    border-right: 0.25mm solid #000;
    font: bold 12.1pt/1 "HGP創英角ｺﾞｼｯｸUB", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
  }
  .name-tag-label span { writing-mode: vertical-rl; }
  .name-tag-pet {
    place-self: center;
    max-width: 100%;
    padding: 0 1mm;
    text-align: center;
    overflow-wrap: anywhere;
    font-family: "HGPｺﾞｼｯｸE", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
    font-weight: 700;
    font-size: min(24.2pt, calc(85mm / var(--characters)));
  }
  .name-tag-dates,
  .name-tag-times {
    display: flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }
  .hotel-name-tag .name-tag-dates { border-bottom: 0.25mm solid #000; }
  .hotel-name-tag .name-tag-times { font-weight: 700; }
  .name-tag-date { display: inline-flex; align-items: center; }
  .name-tag-date span,
  .name-tag-time span { display: inline-block; min-width: 1em; text-align: center; }
  .name-tag-date span:last-of-type { min-width: 1.1em; }
  .name-tag-time span { min-width: 1.3em; }
  .name-tag-range { padding: 0 0.3em; }
  .name-tag-times .name-tag-range { padding: 0 1em; }
  .wide-hotel-name-tag {
    width: ${WIDE_HOTEL_NAME_TAG_SIZE.width}mm;
    height: ${WIDE_HOTEL_NAME_TAG_SIZE.height}mm;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 28.55mm 24.87mm 1fr;
    font-family: "BIZ UDPゴシック", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
  }
  .wide-name-tag-header {
    display: grid;
    grid-template-columns: 7fr 3fr;
    align-items: center;
    padding: 0 4mm;
    font-weight: 700;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .wide-name-tag-pet { font-size: min(33.84pt, calc(118mm / var(--characters))); }
  .wide-name-tag-breed { font-size: min(33.84pt, calc(50mm / var(--characters))); }
  .wide-name-tag-breed span { display: inline-block; min-width: 1.5em; }
  .wide-hotel-name-tag .name-tag-dates {
    /* 数字と括弧は OS 共通の書体を優先し、両端に切り取り線までの余裕を取る。 */
    font-family: Arial, "BIZ UDPゴシック", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif;
    font-size: 42pt;
    padding-inline: 3mm;
  }
  .wide-hotel-name-tag .name-tag-times { font-size: 45.12pt; font-weight: 700; }
`;

function characterCount(value: string): number {
  return Math.max(1, [...value].length);
}

function renderDates(karte: Karte, wide: boolean): string {
  const punctuation = wide ? ['(', '〜', ')'] : ['（', '～', '）'];
  const [open, separator, close] = punctuation;
  const date = (jstDate: string, weekday: string) => {
    const [, month, day] = jstDate.split('/');
    return `<span class="name-tag-date"><span>${esc(month ?? '')}</span>/<span>${esc(day ?? '')}</span>${open}<span>${esc(weekday)}</span>${close}</span>`;
  };
  return `<div class="name-tag-dates">${date(karte.startDate, karte.inWeekday)}<span class="name-tag-range">${separator}</span>${date(karte.endDate, karte.outWeekday)}</div>`;
}

function renderTimes(karte: Karte, wide: boolean): string {
  const time = (value: string) => {
    const [hour, minute] = value.split(':');
    return `<span class="name-tag-time"><span>${esc(hour ?? '')}</span>${wide ? '：' : ':'}<span>${esc(minute ?? '')}</span></span>`;
  };
  return `<div class="name-tag-times">${time(karte.inTime)}<span class="name-tag-range">${wide ? '〜' : '～'}</span>${time(karte.outTime)}</div>`;
}

/** 「★ホテル　名札.xlsx」の「名札　小B5」から1枚分。 */
export function renderHotelNameTag(karte: Karte, name: string): string {
  return `<section class="hotel-name-tag" aria-label="ホテル名札">
    <div class="name-tag-header">
      <div class="name-tag-label"><span>おなまえ</span></div>
      <div class="name-tag-pet" style="--characters:${characterCount(name)}">${esc(name)}</div>
    </div>
    ${renderDates(karte, false)}
    ${renderTimes(karte, false)}
  </section>`;
}

/** 「★ホテル　名札横長.xlsx」の「名札　空」から1枚分。 */
export function renderWideHotelNameTag(karte: Karte, name: string): string {
  const breed = `（${karte.breed}）`;
  return `<section class="wide-hotel-name-tag" aria-label="ホテル名札 横長">
    <div class="wide-name-tag-header">
      <div class="wide-name-tag-pet" style="--characters:${characterCount(name)}">${esc(name)}</div>
      <div class="wide-name-tag-breed" style="--characters:${characterCount(breed)}">（<span>${esc(karte.breed)}</span>）</div>
    </div>
    ${renderDates(karte, true)}
    ${renderTimes(karte, true)}
  </section>`;
}
