/**
 * ホテル印刷（一括印刷・予約表）の対象にするカレンダー（category.id）。
 * 種別が PET_HOTEL でも「二子玉愛犬教室」「学科」などホテル以外のカレンダーが
 * あるため、種別ではなくこのIDで判定する。店舗が増減したらここを編集する。
 */
export interface HotelStore {
  key: 'honten' | 'futako';
  /** category.name が空だった場合の店舗表示名 */
  label: string;
}

const HOTEL_STORES: Readonly<Record<number, HotelStore>> = {
  43275: { key: 'honten', label: '本店ペットホテル' },
  54245: { key: 'futako', label: '二子玉ペットホテル' },
};

export function hotelStoreOf(
  categoryId: number | null | undefined,
): HotelStore | undefined {
  return categoryId == null ? undefined : HOTEL_STORES[categoryId];
}
