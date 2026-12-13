const jstDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 日時（ISO文字列 or Date）をJSTの YYYY-MM-DD に変換する。不正な値は null。 */
export function jstDateOf(value: string | Date | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = jstDate.formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 本日のJST日付 YYYY-MM-DD。 */
export function jstToday(): string {
  return jstDateOf(new Date())!;
}

/** 指定した月（YYYY-MM）の末日。 */
export function lastDayOfMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
}
