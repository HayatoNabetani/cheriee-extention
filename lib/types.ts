/**
 * シェリー詳細API (`GET /v2/companies/{companyId}/schedules/{scheduleId}`) の
 * レスポンス型（実測ベース・部分定義）。付録A参照。
 *
 * 実APIは未定義フィールドを追加し得るため、すべて optional として扱い、
 * マッピング側（mapResponseToKarte）で安全に欠損を吸収する。
 */

export interface CherieeCustomer {
  lastName?: string;
  firstName?: string;
  postalCode?: string;
  prefecture?: string;
  city?: string;
  address?: string;
  telephone1?: string;
  telephone2?: string;
  /** その他欄候補（例「送迎」） */
  memo?: string;
}

export interface CherieeAnimal {
  id?: number | string;
  name?: string;
  nameKana?: string;
  type?: string; // 例 "DOGS"
  breed?: string;
  /** 年齢算出に使用（例 "2024-10-25"） */
  birthday?: string;
  /** "MALE" | "FEMALE" | その他 */
  sex?: string;
  castrated?: boolean;
  /** お薬 有/無 */
  dosaged?: boolean;
  picture?: string;
  customer?: CherieeCustomer;
}

export interface CherieeCategory {
  /** カテゴリID（例 本店ペットホテル=43275 / 二子玉ペットホテル=54245） */
  id?: number;
  /** 例 "PET_HOTEL" / "PET_SALON" 等。用途の違うカレンダーも混ざるため判定には id を使う */
  category?: string;
  /** 表示名（例 "本店ペットホテル"） */
  name?: string;
}

export interface CherieeScheduleDetail {
  /** 明細行（S/SC/内容）。トリミング予約だと入る想定。空のことあり。 */
  name?: string;
  type?: string;
  quantity?: number;
  price?: number;
  [key: string]: unknown;
}

export interface CherieeInvoice {
  status?: string; // 例 "AVAILABLE"
  total?: number;
  details?: unknown[];
}

export interface CherieeScheduleResponse {
  id?: number;
  /** 予約番号（UI表示・例 "18afbd17"） */
  code?: string;
  createdAt?: string; // UTC
  updatedAt?: string; // UTC
  /** 担当スタッフID（名前は別途解決） */
  staffId?: number | string;
  type?: string; // 例 "BASIC"
  route?: string; // 予約経路 例 "TEL"
  /** 来店済み等。キャンセル判定に使用。例 "COMPLETE" / "CANCELED" */
  status?: string;
  startedAt?: string; // UTC お預り(IN)
  endedAt?: string; // UTC お迎え(OUT)
  paid?: boolean;
  total?: number;
  tax?: number;
  totalTime?: number; // 0のことあり→自前算出
  memo?: string; // 備考
  category?: CherieeCategory;
  details?: CherieeScheduleDetail[];
  animal?: CherieeAnimal;
  invoice?: CherieeInvoice;
  [key: string]: unknown;
}

/* ───────── interceptor(MAIN) ⇄ ui(ISOLATED) 間のメッセージ ───────── */

/** window.postMessage で渡すメッセージの識別子 */
export const KARTE_MESSAGE_SOURCE = 'cheriee-karte' as const;

interface KarteMessage<T extends string> {
  source: typeof KARTE_MESSAGE_SOURCE;
  type: T;
}

/** 指定した type の自前メッセージか。個別の項目は各ガードで確かめる。 */
function isKarteMessage(
  value: unknown,
  type: string,
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  return m.source === KARTE_MESSAGE_SOURCE && m.type === type;
}

/** 横取り・再取得した予約詳細（MAIN → ISOLATED） */
export interface ScheduleCapturedMessage extends KarteMessage<'schedule-response'> {
  scheduleId: string;
  data: CherieeScheduleResponse;
  /** リクエストURL（companyId の抽出に使う） */
  url?: string;
}

export function isScheduleCapturedMessage(
  value: unknown,
): value is ScheduleCapturedMessage {
  return (
    isKarteMessage(value, 'schedule-response') &&
    typeof value.scheduleId === 'string' &&
    typeof value.data === 'object' &&
    value.data !== null
  );
}

/** シェリーが読み込んだ会社別のスタッフ名（MAIN → ISOLATED）。 */
export interface StaffNamesMessage extends KarteMessage<'staff-names'> {
  companyId: string;
  names: [id: string, name: string][];
}

export function isStaffNamesMessage(value: unknown): value is StaffNamesMessage {
  return (
    isKarteMessage(value, 'staff-names') &&
    typeof value.companyId === 'string' &&
    Array.isArray(value.names) &&
    value.names.every((entry) =>
      Array.isArray(entry) &&
      typeof entry[0] === 'string' &&
      typeof entry[1] === 'string',
    )
  );
}

/** 詳細の再取得依頼（ISOLATED → MAIN）。保存済みトークンで MAIN がfetchする。 */
export interface FetchRequestMessage extends KarteMessage<'fetch-request'> {
  ids: string[];
}

export function isFetchRequestMessage(
  value: unknown,
): value is FetchRequestMessage {
  return isKarteMessage(value, 'fetch-request') && Array.isArray(value.ids);
}

/** 再取得の完了通知（MAIN → ISOLATED） */
export interface FetchDoneMessage extends KarteMessage<'fetch-done'> {
  /** 取得失敗件数 */
  errors: number;
  /** トークン/会社ID未取得などで実行できなかった場合の理由 */
  reason?: 'no-token';
}

export function isFetchDoneMessage(value: unknown): value is FetchDoneMessage {
  return isKarteMessage(value, 'fetch-done');
}

/** 表示中の期間（検索ボディ/カレンダークエリ）を捕捉した通知（MAIN → ISOLATED）。
 * これを受けて ISOLATED 側が店舗別件数を再取得する。 */
export type RangeCapturedMessage = KarteMessage<'range-captured'>;

export function isRangeCapturedMessage(
  value: unknown,
): value is RangeCapturedMessage {
  return isKarteMessage(value, 'range-captured');
}

/** 一括印刷の出力先: カルテ・名札 / 月間のホテル予約表 / 月間のトリミング予約表 */
export type PrintOutput = 'karte' | 'reservation-table' | 'trimming-table';

/** 「全て印刷」用に、全店舗・対象期間の予約IDを集める依頼（ISOLATED → MAIN） */
export interface GatherPrintRequestMessage extends KarteMessage<'gather-print-request'> {
  /** 指定時は表示中の期間ではなく、このJST日付のチェックイン予約を収集する。 */
  targetDate?: string;
  /** 指定時は、この月に始まる予約（予約表用）を収集する。 */
  targetMonth?: string;
  output?: PrintOutput;
}

export function isGatherPrintRequestMessage(
  value: unknown,
): value is GatherPrintRequestMessage {
  return isKarteMessage(value, 'gather-print-request');
}

/** 集めた予約ID（全店舗・対象期間）の返却（MAIN → ISOLATED） */
export interface PrintIdsMessage extends KarteMessage<'print-ids'> {
  ids: string[];
  reason?: 'no-token' | 'no-range';
  /** 対象にするチェックイン日（JST, YYYY-MM-DD） */
  targetStartDate?: string;
  /** 予約表の対象月（JST, YYYY-MM） */
  targetMonth?: string;
  output?: PrintOutput;
  /**
   * 一覧（検索API）の予約そのもの。月間の予約表は一覧の項目だけで作れるため、
   * 指定時はこれを使い、詳細の再取得を省く。
   */
  schedules?: CherieeScheduleResponse[];
  /** schedules の会社ID（担当者名の解決に使う） */
  companyId?: string;
}

export function isPrintIdsMessage(value: unknown): value is PrintIdsMessage {
  return isKarteMessage(value, 'print-ids') && Array.isArray(value.ids);
}

/** 本日の店舗別予約数の取得依頼（ISOLATED → MAIN） */
export type TodayCountsRequestMessage = KarteMessage<'today-counts-request'>;

export function isTodayCountsRequestMessage(
  value: unknown,
): value is TodayCountsRequestMessage {
  return isKarteMessage(value, 'today-counts-request');
}

/** 1店舗ぶんの件数（count が null は取得失敗） */
export interface TenantCount {
  name: string;
  count: number | null;
}

/** 表示する1グループ（例: 本日 / 選択日）の店舗別件数 */
export interface CountGroup {
  /** 見出しラベル（例 "本日" / "6/23(火)"） */
  label: string;
  results: TenantCount[];
}

/** 店舗別予約数（MAIN → ISOLATED）。groups[0]=本日, [1]=選択日(任意) */
export interface TodayCountsMessage extends KarteMessage<'today-counts'> {
  groups: CountGroup[];
  reason?: 'no-token';
}

export function isTodayCountsMessage(
  value: unknown,
): value is TodayCountsMessage {
  return isKarteMessage(value, 'today-counts') && Array.isArray(value.groups);
}
