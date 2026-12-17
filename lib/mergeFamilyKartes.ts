import type { Karte } from './mapResponseToKarte';

/** 用紙1枚分。同じ家の犬をまとめたときは、性別の印を頭数分持つ。 */
export interface HotelSheet {
  karte: Karte;
  sexMarks: Karte['sexMark'][];
  /** まとめた予約が、渡された配列の何番目だったか。 */
  sources: number[];
}

/** 名前に添えられた丸括弧の補足（例「チャチャ(高齢料金)」）を除く。全角・半角・入れ子に対応。 */
export function plainName(value: string): string {
  let depth = 0;
  let name = '';
  for (const char of value) {
    if (char === '（' || char === '(') depth += 1;
    else if ((char === '）' || char === ')') && depth > 0) depth -= 1;
    else if (depth === 0) name += char;
  }
  return name.trim();
}

const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** 全員が同じ値ならその値、違えば手書き用に空欄。 */
function common<T extends string>(values: T[]): T | '' {
  const [first, ...rest] = unique(values);
  return first !== undefined && rest.length === 0 ? first : '';
}

/** 全員共通ならそのまま、違えば「犬名：内容」で並べる。 */
function perDog(kartes: Karte[], textOf: (karte: Karte) => string): string[] {
  const texts = unique(kartes.map(textOf));
  if (texts.length === 1) return texts.filter(Boolean);
  return texts.filter(Boolean).map((text) => {
    const names = kartes.filter((k) => textOf(k) === text).map((k) => k.animalName);
    return `${names.join('・')}：${text}`;
  });
}

interface Member {
  karte: Karte;
  index: number;
}

function mergeFamily(members: [Member, ...Member[]]): HotelSheet {
  const kartes = members.map((m) => m.karte);
  const first = members[0].karte;
  const sexMarks = unique(kartes.map((k) => k.sexMark));
  const sources = members.map((m) => m.index);
  if (kartes.length === 1) return { karte: first, sexMarks, sources };

  const medicated = kartes.filter((k) => k.medicine === '有');
  const medicine = medicated.length > 0 ? '有' : common(kartes.map((k) => k.medicine));
  const memo = [
    medicated.length > 0 && medicated.length < kartes.length
      ? `お薬あり：${medicated.map((k) => k.animalName).join('・')}`
      : '',
    ...perDog(kartes, (k) => k.memo),
  ].filter(Boolean).join('\n');

  return {
    sexMarks,
    sources,
    karte: {
      ...first,
      code: kartes.map((k) => k.code).filter(Boolean).join(' / '),
      animalName: kartes.map((k) => k.animalName).filter(Boolean).join('・'),
      breed: unique(kartes.map((k) => k.breed).filter(Boolean)).join('・'),
      sexMark: common(kartes.map((k) => k.sexMark)),
      age: common(kartes.map((k) => k.age)),
      paid: common(kartes.map((k) => k.paid)),
      amount: '',
      details: perDog(kartes, (k) => k.details.join(' ／ ')),
      medicine,
      other: perDog(kartes, (k) => k.other).join('\n'),
      memo,
    },
  };
}

/**
 * 同じ家の犬（同じ店舗・同じ姓・同じチェックイン/アウト日時）を1枚にまとめる。
 * 並びは最初に出てきた順。キャンセルの予約は有効な予約とまとめない。
 * 姓と犬名は、括弧書きの補足を除いた形にする。
 */
export function mergeFamilyKartes(kartes: Karte[]): HotelSheet[] {
  const families = new Map<string, [Member, ...Member[]]>();
  kartes.forEach((original, index) => {
    const karte = {
      ...original,
      ownerLastName: plainName(original.ownerLastName),
      animalName: plainName(original.animalName),
    };
    const key = karte.ownerLastName
      ? JSON.stringify([
          karte.categoryId, karte.ownerLastName, karte.canceled,
          karte.startDate, karte.inTime, karte.endDate, karte.outTime,
        ])
      : `single:${index}`;
    families.set(key, [...(families.get(key) ?? []), { karte, index }]);
  });
  return [...families.values()].map(mergeFamily);
}
