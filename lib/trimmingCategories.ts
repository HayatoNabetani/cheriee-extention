/**
 * トリミング（カルテの区分・トリミング予約表）として扱うカレンダー（category.id）。
 * 種別 PET_SALON には「二子玉セルフ」「お手入れ」「モデル犬」も含まれるため、
 * 種別ではなくこのIDで判定する。店舗が増減したらここを編集する。
 */
export const TRIMMING_CATEGORY_IDS: readonly number[] = [
  43276, // 本店トリミングサロン
  54246, // 二子玉トリミングサロン
];

export function isTrimmingCategory(
  categoryId: number | null | undefined,
): boolean {
  return categoryId != null && TRIMMING_CATEGORY_IDS.includes(categoryId);
}
