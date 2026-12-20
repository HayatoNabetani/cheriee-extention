import type { Karte } from './mapResponseToKarte';
import { mergeFamilyKartes } from './mergeFamilyKartes';
import {
  HOTEL_KARTE_HEIGHT_MM,
  HOTEL_KARTE_STYLES,
  HOTEL_KARTE_TEMPLATE,
  HOTEL_KARTE_WIDTH_MM,
  renderHotelKarte,
} from './renderHotelKarte';
import {
  HOTEL_NAME_TAG_SIZE,
  HOTEL_NAME_TAG_STYLES,
  WIDE_HOTEL_NAME_TAG_SIZE,
  renderHotelNameTag,
  renderWideHotelNameTag,
} from './renderHotelNameTags';

// 3点を同じ倍率に揃え、A4の余白と切り取り線用の間隔を確保する。
const PRINT_SCALE = 0.94;
const PRINT_GAP_MM = 2;
const KARTE_PRINT_WIDTH = HOTEL_KARTE_HEIGHT_MM * PRINT_SCALE;
const SMALL_TAG_PRINT_WIDTH = HOTEL_NAME_TAG_SIZE.width * PRINT_SCALE;
const MINI_WIDE_TAG_PRINT_WIDTH = KARTE_PRINT_WIDTH - SMALL_TAG_PRINT_WIDTH - PRINT_GAP_MM;
const MINI_WIDE_TAG_SCALE = MINI_WIDE_TAG_PRINT_WIDTH / WIDE_HOTEL_NAME_TAG_SIZE.width;

const SHEET_STYLES = `
  @page { size: A4 portrait; margin: 5mm; }
  body {
    margin: 0;
    color: #000;
    font-family: "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .hotel-print-sheet {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: ${PRINT_GAP_MM}mm;
    width: ${KARTE_PRINT_WIDTH}mm;
    margin: 0 auto;
    padding-top: 0.6mm;
    break-inside: avoid;
  }
  .hotel-print-sheet + .hotel-print-sheet { break-before: page; }
  .hotel-print-tag-row {
    display: flex;
    align-items: flex-start;
    gap: ${PRINT_GAP_MM}mm;
  }
  .hotel-print-piece {
    position: relative;
    flex: none;
    overflow: clip;
    outline: 0.15mm dashed #666;
    outline-offset: 0.35mm;
  }
  .hotel-print-source {
    position: absolute;
    inset: 0 auto auto 0;
    /* 名札は縮小後の寸法を改ページの判定にも使う。 */
    zoom: ${PRINT_SCALE};
  }
  .hotel-print-karte {
    width: ${KARTE_PRINT_WIDTH}mm;
    height: ${HOTEL_KARTE_WIDTH_MM * PRINT_SCALE}mm;
  }
  .hotel-print-karte .hotel-print-source {
    zoom: 1;
    transform-origin: top left;
    transform: translateX(${KARTE_PRINT_WIDTH}mm) rotate(90deg) scale(${PRINT_SCALE});
  }
  .hotel-print-wide-tag {
    width: ${WIDE_HOTEL_NAME_TAG_SIZE.width * PRINT_SCALE}mm;
    height: ${WIDE_HOTEL_NAME_TAG_SIZE.height * PRINT_SCALE}mm;
  }
  .hotel-print-small-tag {
    width: ${SMALL_TAG_PRINT_WIDTH}mm;
    height: ${HOTEL_NAME_TAG_SIZE.height * PRINT_SCALE}mm;
  }
  /* 名札（小）の右の余白に、横長名札の縮小版を縦に2枚並べる。 */
  .hotel-print-mini-column {
    display: flex;
    flex-direction: column;
    gap: ${PRINT_GAP_MM}mm;
  }
  .hotel-print-mini-wide-tag {
    width: ${MINI_WIDE_TAG_PRINT_WIDTH}mm;
    height: ${WIDE_HOTEL_NAME_TAG_SIZE.height * MINI_WIDE_TAG_SCALE}mm;
  }
  .hotel-print-mini-wide-tag .hotel-print-source { zoom: ${MINI_WIDE_TAG_SCALE}; }
`;

/** 選択した予約ごとに、カルテと名札をA4用紙にまとめる。同じ家の犬は1枚にする。 */
export function renderHotelPrint(kartes: Karte[]): string {
  const sheets = mergeFamilyKartes(kartes).map(({ karte, sexMarks }) => {
    const name = [karte.ownerLastName, karte.animalName].filter(Boolean).join('　');
    const wideTag = renderWideHotelNameTag(karte, name);
    const miniWideTag = `
          <div class="hotel-print-piece hotel-print-mini-wide-tag">
            <div class="hotel-print-source">${wideTag}</div>
          </div>`;
    return `
    <section class="hotel-print-sheet" aria-label="ホテル予約印刷">
      <div class="hotel-print-piece hotel-print-karte">
        <div class="hotel-print-source">${renderHotelKarte(karte, name, sexMarks)}</div>
      </div>
      <div class="hotel-print-piece hotel-print-wide-tag">
        <div class="hotel-print-source">${wideTag}</div>
      </div>
      <div class="hotel-print-tag-row">
        <div class="hotel-print-piece hotel-print-small-tag">
          <div class="hotel-print-source">${renderHotelNameTag(karte, name)}</div>
        </div>
        <div class="hotel-print-mini-column">${miniWideTag}${miniWideTag}</div>
      </div>
    </section>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <title>ホテル予約印刷（${kartes.length}件）</title>
  <style>${SHEET_STYLES}${HOTEL_KARTE_STYLES}${HOTEL_NAME_TAG_STYLES}</style>
</head>
<body>
  ${HOTEL_KARTE_TEMPLATE}
  ${sheets}
</body>
</html>`;
}
