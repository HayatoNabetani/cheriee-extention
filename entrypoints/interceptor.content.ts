import {
  KARTE_MESSAGE_SOURCE,
  isFetchRequestMessage,
  isTodayCountsRequestMessage,
  isGatherPrintRequestMessage,
  type ScheduleCapturedMessage,
  type ScheduleListMessage,
  type StaffNamesMessage,
  type FetchDoneMessage,
  type CherieeScheduleResponse,
} from '@/lib/types';
import { countSchoolVisits, remainingSchoolTickets, validSchoolOptions, type SchoolRequest, type SchoolResult } from '@/lib/schoolAttendance';

/**
 * MAINワールド。ページの fetch / XMLHttpRequest をラップし、
 * シェリーAPIのレスポンスを横取りして window.postMessage で ISOLATED 側へ渡す。
 *
 *  - 詳細: `GET /v2/companies/{companyId}/schedules/{数値id}` → 'schedule-response'
 *  - 一覧: `GET /v2/companies/{companyId}/schedules?...`      → 'schedule-list'（ID群）
 *
 * さらに、ISOLATED からの 'fetch-request' を受けて、横取りで控えた Bearer トークンと
 * companyId を使い詳細APIを再取得する（「全て印刷」用）。ページ自身のオリジンからの
 * fetch なので追加の host 権限は不要。トークン/PII は外部送信・永続化しない。
 */
export default defineContentScript({
  matches: ['https://cheriee.biz/*'],
  // ページ自身の fetch/XHR より前にパッチを当てるため document_start。
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    const ORIGIN = window.location.origin;
    // /v2/companies/{companyId}/schedules/{数値id}
    const SCHEDULE_RE = /\/v2\/companies\/([^/]+)\/schedules\/(\d+)(?:[/?#]|$)/;
    // 一覧は「予約の検索」結果のみ採用する。
    // 汎用 /schedules（カレンダー/日次ビュー等の全カテゴリ一覧）を拾うと、
    // 画面の絞り込み結果と件数がズレるため /schedules/search に限定。
    const LIST_RE = /\/v2\/companies\/([^/]+)\/schedules\/search(?:[/?#]|$)/;
    // カレンダー（月/週/日ビュー）。期間は start/end クエリで持つ。
    const CALENDAR_RE = /\/v2\/companies\/([^/]+)\/schedules\/calendar\//;
    const RESOURCE_LIST_RE = /^https:\/\/api\.cheriee\.jp\/v2\/companies\/([^/?#]+)\/resources\/?(?:[?#]|$)/;
    const staffNamesByCompany = new Map<string, StaffNamesMessage['names']>();

    // 再取得に使うため、直近に見た会社IDとトークンを保持（メモリのみ）。
    let lastCompanyId: string | undefined;
    let lastAuth: string | undefined;

    // 全店舗まとめ検索のため、検索ボディ（日付・条件）と全店舗IDを保持。
    let lastSearchBody: Record<string, unknown> | null = null;
    const tenantIds = new Set<string>();

    function rememberCreds(companyId?: string, auth?: string): void {
      if (companyId) lastCompanyId = companyId;
      if (auth) lastAuth = auth;
    }

    /** どの api.cheriee.jp リクエストからでも会社IDを拾う（/tenants 等含む） */
    function rememberCompanyFromUrl(url: string | undefined): void {
      if (!url) return;
      const m = /\/v2\/companies\/([^/]+)\//.exec(url);
      if (m && m[1]) lastCompanyId = m[1];
    }

    /** 検索リクエストのボディ（POST JSON）を控える。tenantId も収集。 */
    function postRangeCaptured(): void {
      window.postMessage(
        { source: KARTE_MESSAGE_SOURCE, type: 'range-captured' },
        ORIGIN,
      );
    }

    function captureSearchBody(rawBody: unknown): void {
      if (typeof rawBody !== 'string') return;
      try {
        const obj = JSON.parse(rawBody) as Record<string, unknown>;
        lastSearchBody = obj;
        if (typeof obj.tenantId === 'string') tenantIds.add(obj.tenantId);
        postRangeCaptured();
      } catch {
        /* JSONでなければ無視 */
      }
    }

    /** カレンダー(月/週/日)リクエストの URL から表示中の期間を控える */
    function captureCalendar(url: string | undefined): boolean {
      if (!url) return false;
      const m = CALENDAR_RE.exec(url);
      if (!m) return false;
      rememberCreds(m[1], undefined);
      try {
        const u = new URL(url, ORIGIN);
        const start = u.searchParams.get('start');
        const end = u.searchParams.get('end');
        const tenantId = u.searchParams.get('tenantId');
        if (start && end) {
          lastSearchBody = { start, end, ...(tenantId ? { tenantId } : {}) };
          if (tenantId) tenantIds.add(tenantId);
          console.info(`[cheriee-karte] calendar range: ${start}..${end}`);
          postRangeCaptured();
        }
      } catch {
        /* URLでなければ無視 */
      }
      return true;
    }

    /** 店舗一覧（URLに tenant を含む）レスポンスから tenantId を収集。 */
    function captureTenants(url: string, data: unknown): void {
      let arr: unknown[] | null = null;
      if (Array.isArray(data)) arr = data;
      else if (data && typeof data === 'object') {
        for (const key of ['data', 'tenants', 'items', 'results', 'rows', 'list']) {
          const v = (data as Record<string, unknown>)[key];
          if (Array.isArray(v)) {
            arr = v;
            break;
          }
        }
      }
      if (!arr) return;
      let added = 0;
      for (const t of arr) {
        if (t && typeof t === 'object') {
          const id = (t as Record<string, unknown>).id;
          if (typeof id === 'string' && !tenantIds.has(id)) {
            tenantIds.add(id);
            added++;
          }
        }
      }
      if (added > 0) {
        console.info(
          `[cheriee-karte] tenants captured: ${url} → 全${tenantIds.size}店舗`,
        );
      }
    }

    function emit(
      scheduleId: string,
      data: CherieeScheduleResponse,
      url?: string,
      auth?: string,
    ): void {
      const msg: ScheduleCapturedMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'schedule-response',
        scheduleId,
        data,
        url,
        auth,
      };
      window.postMessage(msg, ORIGIN);
    }

    function emitList(ids: string[]): void {
      if (ids.length === 0) return;
      const msg: ScheduleListMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'schedule-list',
        ids,
      };
      window.postMessage(msg, ORIGIN);
    }

    function postStaffNames(companyId: string, names: StaffNamesMessage['names']): void {
      const message: StaffNamesMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'staff-names',
        companyId,
        names,
      };
      window.postMessage(message, ORIGIN);
    }

    function captureStaffNames(companyId: string, data: unknown): void {
      if (!Array.isArray(data)) return;
      const names: StaffNamesMessage['names'] = [];
      for (const entry of data) {
        if (typeof entry !== 'object' || entry === null) continue;
        const { id, name, role } = entry as Record<string, unknown>;
        // staffId はホテルの部屋も指すことがあるため、部屋名は受付者欄へ渡さない。
        if (role === 'ROLE_ROOM' || typeof name !== 'string') continue;
        const staffId = typeof id === 'number' || typeof id === 'string' ? String(id) : '';
        const staffName = name.trim();
        if (/^\d+$/.test(staffId) && staffName) names.push([staffId, staffName]);
      }
      staffNamesByCompany.set(companyId, names);
      postStaffNames(companyId, names);
    }

    function resourceListCompany(
      url: string | undefined,
      method: string,
    ): string | undefined {
      return String(method).toUpperCase() === 'GET' && url
        ? RESOURCE_LIST_RE.exec(url)?.[1]
        : undefined;
    }

    function detailMatch(url: string | undefined): {
      companyId: string;
      id: string;
    } | null {
      if (!url) return null;
      const m = SCHEDULE_RE.exec(url);
      return m && m[1] && m[2] ? { companyId: m[1], id: m[2] } : null;
    }

    function listMatch(url: string | undefined): string | null {
      if (!url) return null;
      // 詳細(/{id})は除外
      if (SCHEDULE_RE.test(url)) return null;
      const m = LIST_RE.exec(url);
      return m && m[1] ? m[1] : null;
    }

    /** 一覧レスポンス本体から予約ID配列を抽出（配列 or {data/schedules/items/...:[]}） */
    function extractListIds(data: unknown): string[] {
      let arr: unknown[] | null = null;
      if (Array.isArray(data)) {
        arr = data;
      } else if (data && typeof data === 'object') {
        for (const key of ['data', 'schedules', 'items', 'results', 'rows', 'list']) {
          const v = (data as Record<string, unknown>)[key];
          if (Array.isArray(v)) {
            arr = v;
            break;
          }
        }
      }
      if (!arr) return [];
      const ids: string[] = [];
      for (const item of arr) {
        if (item && typeof item === 'object') {
          const id = (item as Record<string, unknown>).id;
          if (typeof id === 'number') ids.push(String(id));
          else if (typeof id === 'string' && /^\d+$/.test(id)) ids.push(id);
        }
      }
      return ids;
    }

    /** 横取りした生テキスト/JSONを詳細 / 一覧 / 店舗一覧 / スタッフ名として処理 */
    function handleBody(
      url: string | undefined,
      parse: () => unknown,
      resourceCompanyId?: string,
    ): void {
      if (resourceCompanyId) {
        try {
          captureStaffNames(resourceCompanyId, parse());
        } catch {
          /* リソース一覧が取得できなければ無視 */
        }
        return;
      }
      // 店舗一覧（URLに tenant を含む）→ tenantId 収集
      if (url && /tenant/i.test(url) && !LIST_RE.test(url) && !SCHEDULE_RE.test(url)) {
        try {
          captureTenants(url, parse());
        } catch {
          /* 店舗一覧でなければ無視 */
        }
        return;
      }
      const detail = detailMatch(url);
      if (detail) {
        rememberCreds(detail.companyId, undefined);
        try {
          const data = parse() as CherieeScheduleResponse;
          if (data) emit(detail.id, data, url, lastAuth);
        } catch {
          /* JSONでない/解析失敗は無視 */
        }
        return;
      }
      const listCompany = listMatch(url);
      if (listCompany) {
        rememberCreds(listCompany, undefined);
        try {
          const ids = extractListIds(parse());
          // 切り分け用ログ: どのURLが何件返しているか（5件 vs 12件 の特定に使う）
          console.info(
            `[cheriee-karte] list captured (${ids.length}件): ${url}`,
          );
          emitList(ids);
        } catch {
          /* 一覧でない/解析失敗は無視 */
        }
      }
    }

    function authFromHeaders(
      headers: HeadersInit | undefined,
    ): string | undefined {
      if (!headers) return undefined;
      try {
        if (headers instanceof Headers) {
          return headers.get('authorization') ?? undefined;
        }
        if (Array.isArray(headers)) {
          const hit = headers.find(([k]) => k.toLowerCase() === 'authorization');
          return hit?.[1];
        }
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === 'authorization') return String(v);
        }
      } catch {
        /* noop */
      }
      return undefined;
    }

    /* ───────── fetch パッチ ───────── */
    const origFetch = window.fetch;
    window.fetch = function (
      this: typeof window,
      ...args: Parameters<typeof fetch>
    ): Promise<Response> {
      const [input, init] = args;
      const url =
        typeof input === 'string'
          ? input
          : input instanceof Request
            ? input.url
            : input instanceof URL
              ? input.href
              : String(input);

      const promise = origFetch.apply(this, args);

      rememberCompanyFromUrl(url); // どのapi呼び出しからでも会社IDを拾う
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const resourceCompanyId = resourceListCompany(url, method);
      const inspect =
        !!resourceCompanyId ||
        !!detailMatch(url) ||
        !!listMatch(url) ||
        /tenant/i.test(url);
      if (listMatch(url) && typeof init?.body === 'string') {
        captureSearchBody(init.body); // 検索条件（日付等）を控える
      }
      captureCalendar(url); // カレンダー表示中の期間を控える
      if (inspect) {
        const auth =
          authFromHeaders(init?.headers) ??
          (input instanceof Request
            ? input.headers.get('authorization') ?? undefined
            : undefined);
        rememberCreds(undefined, auth);
        promise
          .then((res) => {
            if (resourceCompanyId && !res.ok) return;
            res
              .clone()
              .text()
              .then((text) => handleBody(url, () => JSON.parse(text), resourceCompanyId))
              .catch(() => {
                /* 本文読めず無視 */
              });
          })
          .catch(() => {
            /* fetch自体の失敗は無視 */
          });
      }
      return promise;
    } as typeof window.fetch;

    /* ───────── XMLHttpRequest パッチ ───────── */
    interface PatchedXHR extends XMLHttpRequest {
      __cheriee_url?: string;
      __cheriee_auth?: string;
      __cheriee_method?: string;
    }

    const proto = XMLHttpRequest.prototype;
    const origOpen = proto.open;
    const origSend = proto.send;
    const origSetHeader = proto.setRequestHeader;

    proto.open = function (
      this: PatchedXHR,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      this.__cheriee_url = typeof url === 'string' ? url : url.href;
      this.__cheriee_method = method;
      rememberCompanyFromUrl(this.__cheriee_url); // 会社IDを拾う
      // @ts-expect-error 可変長を原関数へ素通し
      return origOpen.call(this, method, url, ...rest);
    };

    proto.setRequestHeader = function (
      this: PatchedXHR,
      name: string,
      value: string,
    ) {
      if (name.toLowerCase() === 'authorization') {
        this.__cheriee_auth = value;
        rememberCreds(undefined, value);
      }
      return origSetHeader.call(this, name, value);
    };

    proto.send = function (this: PatchedXHR, ...args: unknown[]) {
      const url = this.__cheriee_url;
      const resourceCompanyId = resourceListCompany(url, this.__cheriee_method ?? '');
      if (listMatch(url) && typeof args[0] === 'string') {
        captureSearchBody(args[0]); // 検索条件（日付等）を控える
      }
      captureCalendar(url); // カレンダー表示中の期間を控える
      const inspect =
        !!resourceCompanyId ||
        !!detailMatch(url) ||
        !!listMatch(url) ||
        (!!url && /tenant/i.test(url));
      if (inspect) {
        this.addEventListener(
          'load',
          () => {
            if (resourceCompanyId && (this.status < 200 || this.status >= 300)) return;
            rememberCreds(undefined, this.__cheriee_auth);
            const rt = this.responseType;
            if (rt === '' || rt === 'text') {
              handleBody(url, () => JSON.parse(this.responseText), resourceCompanyId);
            } else if (rt === 'json') {
              handleBody(url, () => this.response, resourceCompanyId);
            }
          },
          { once: true },
        );
      }
      // @ts-expect-error 可変長を原関数へ素通し
      return origSend.apply(this, args);
    };

    /* ───────── 詳細の再取得（「全て印刷」用） ─────────
     * ISOLATED からの依頼を受け、控えたトークン/companyId で詳細APIを叩く。
     * 取得結果は通常の 'schedule-response' として流す（ui側でキャッシュされる）。 */
    function postDone(ids: string[], errors: number, reason?: 'no-token'): void {
      const msg: FetchDoneMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'fetch-done',
        ids,
        errors,
        reason,
      };
      window.postMessage(msg, ORIGIN);
    }

    async function refetch(ids: string[]): Promise<void> {
      const companyId = lastCompanyId;
      const token = lastAuth;
      if (!companyId || !token) {
        postDone(ids, ids.length, 'no-token');
        return;
      }
      let errors = 0;
      const queue = ids.slice();
      const worker = async (): Promise<void> => {
        for (;;) {
          const id = queue.shift();
          if (id === undefined) return;
          try {
            const url = `https://api.cheriee.jp/v2/companies/${companyId}/schedules/${id}`;
            const res = await origFetch(url, {
              headers: { Authorization: token, 'Accept-Language': 'ja' },
            });
            if (!res.ok) {
              errors++;
              continue;
            }
            const data = (await res.json()) as CherieeScheduleResponse;
            emit(id, data, url, token);
          } catch {
            errors++;
          }
        }
      };
      // 同時実行は控えめに（最大5並列）
      const n = Math.min(5, Math.max(1, ids.length));
      await Promise.all(Array.from({ length: n }, () => worker()));
      postDone(ids, errors);
    }

    /* ───────── 本日の店舗別予約数 ─────────
     * 各店舗(tenantId)について「本日(JST 00:00〜23:59:59)」で /schedules/search を
     * 叩き、件数を数える。origFetch を使うのでパッチに再捕捉されずループしない。
     *
     * 店舗(tenantId と表示名)はこの店舗構成に合わせた固定リスト。店舗が増減・改名
     * したらここを編集する。 */
    const TENANTS: { id: string; name: string }[] = [
      { id: '703ac958-9334-4432-9efa-81aa06768414', name: '二子玉川' },
      { id: 'e1ac2ad2-9c78-4bf8-a2a0-6579878fd8e5', name: 'ドッグカレッジ' },
    ];

    /** 本日(JST)の 00:00:00〜23:59:59 を +09:00 付きISO文字列で返す */
    function todayRangeJst(): { start: string; end: string } {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
      const date = `${get('year')}-${get('month')}-${get('day')}`;
      return {
        start: `${date}T00:00:00+09:00`,
        end: `${date}T23:59:59+09:00`,
      };
    }

    /** 指定したJST日付の 00:00:00〜23:59:59 を返す。 */
    function dateRangeJst(date: string): { start: string; end: string } {
      return {
        start: `${date}T00:00:00+09:00`,
        end: `${date}T23:59:59+09:00`,
      };
    }

    /** 指定したJST月の初日〜末日を返す。 */
    function monthRangeJst(month: string): { start: string; end: string } {
      const [year, monthNumber] = month.split('-').map(Number);
      const lastDay = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
      return {
        start: `${month}-01T00:00:00+09:00`,
        end: `${month}-${String(lastDay).padStart(2, '0')}T23:59:59+09:00`,
      };
    }

    type TenantCount = { name: string; count: number | null };
    type CountGroup = { label: string; results: TenantCount[] };

    function postCounts(groups: CountGroup[], reason?: 'no-token'): void {
      window.postMessage(
        { source: KARTE_MESSAGE_SOURCE, type: 'today-counts', groups, reason },
        ORIGIN,
      );
    }

    /**
     * 指定期間で全店舗の件数を数える。
     * 検索ボディ(template)の条件（カテゴリ/リソース/状態など）はそのまま使い、
     * 店舗(tenantId)と日付(start/end)だけを差し替える。
     */
    async function queryCounts(
      companyId: string,
      token: string,
      start: string,
      end: string,
    ): Promise<TenantCount[]> {
      const template = lastSearchBody ?? {};
      const results: TenantCount[] = [];
      for (const t of TENANTS) {
        try {
          const body = JSON.stringify({
            sort: 'CREATED',
            ...template, // カテゴリ/リソース/状態などの絞り込み条件を引き継ぐ
            tenantId: t.id, // 店舗だけ差し替え
            start, // 日付は対象期間で上書き
            end,
            page: 1,
            size: 500,
          });
          const res = await origFetch(
            `https://api.cheriee.jp/v2/companies/${companyId}/schedules/search`,
            {
              method: 'POST',
              headers: {
                Authorization: token,
                'Accept-Language': 'ja',
                'Content-Type': 'application/json',
              },
              body,
            },
          );
          results.push({
            name: t.name,
            count: res.ok ? extractListIds(await res.json()).length : null,
          });
        } catch {
          results.push({ name: t.name, count: null });
        }
      }
      return results;
    }

    /** ISO(...+09:00) の日付部分(YYYY-MM-DD) */
    const isoDate = (s: string) => s.slice(0, 10);

    /** 選択期間のラベル（例 "6/23(火)" / "6月" / "6/23〜6/25"） */
    function rangeLabel(start: string, end: string): string {
      const sd = isoDate(start);
      const ed = isoDate(end);
      const [sy, sm, sday] = sd.split('-').map(Number);
      const [ey, em, eday] = ed.split('-').map(Number);
      const md = (m: number, d: number) => `${m}/${d}`;

      if (sd === ed) {
        const wd = new Intl.DateTimeFormat('ja-JP', {
          timeZone: 'Asia/Tokyo',
          weekday: 'short',
        }).format(new Date(`${sd}T12:00:00+09:00`));
        return `${md(sm!, sday!)}(${wd})`;
      }
      // 月の1日〜末日ちょうどなら「M月」表記（カレンダー月表示）
      if (sy === ey && sm === em && sday === 1) {
        const lastDay = new Date(Date.UTC(sy!, sm!, 0)).getUTCDate();
        if (eday === lastDay) return `${sm}月`;
      }
      return `${md(sm!, sday!)}〜${md(em!, eday!)}`;
    }

    /** 表示中の選択期間を取得。検索/カレンダーともブラウザURLの start/end を最優先。 */
    function selectedRange(): { start: string; end: string } | null {
      try {
        const u = new URL(window.location.href);
        const start = u.searchParams.get('start');
        const end = u.searchParams.get('end');
        if (start && end) return { start, end };
      } catch {
        /* noop */
      }
      const s = lastSearchBody?.start;
      const e = lastSearchBody?.end;
      if (typeof s === 'string' && typeof e === 'string') return { start: s, end: e };
      return null;
    }

    async function computeCounts(): Promise<void> {
      const companyId = lastCompanyId;
      const token = lastAuth;
      if (!companyId || !token) {
        postCounts([], 'no-token');
        return;
      }
      const today = todayRangeJst();
      const groups: CountGroup[] = [
        { label: '本日', results: await queryCounts(companyId, token, today.start, today.end) },
      ];

      // 選択中の期間が「本日」と異なれば、その期間も追加
      const sel = selectedRange();
      if (
        sel &&
        !(isoDate(sel.start) === isoDate(today.start) &&
          isoDate(sel.end) === isoDate(today.end))
      ) {
        groups.push({
          label: rangeLabel(sel.start, sel.end),
          results: await queryCounts(companyId, token, sel.start, sel.end),
        });
      }
      console.info('[cheriee-karte] 店舗別件数', groups);
      postCounts(groups);
    }

    /* ───────── 「全て印刷」用: 全店舗・対象期間の予約IDを集める ─────────
     * 現在の絞り込みは使わず、表示中の期間で全店舗を検索する。カテゴリの
     * ペットホテル絞り込みは ISOLATED 側が詳細の category で判定する。 */
    function postPrintIds(
      ids: string[],
      reason?: 'no-token' | 'no-range',
      targetStartDate?: string,
      targetMonth?: string,
      output?: 'karte' | 'reservation-table',
    ): void {
      window.postMessage(
        {
          source: KARTE_MESSAGE_SOURCE,
          type: 'print-ids',
          ids,
          reason,
          targetStartDate,
          targetMonth,
          output,
        },
        ORIGIN,
      );
    }

    async function gatherForPrint(
      targetDate?: string,
      targetMonth?: string,
      output: 'karte' | 'reservation-table' = 'karte',
    ): Promise<void> {
      const companyId = lastCompanyId;
      const token = lastAuth;
      if (!companyId || !token) {
        postPrintIds([], 'no-token');
        return;
      }
      // カレンダーから日付指定された場合は、表示中の期間に関係なくその日で検索する。
      const requestedDate =
        typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)
          ? targetDate
          : undefined;
      const requestedMonth =
        typeof targetMonth === 'string' && /^\d{4}-\d{2}$/.test(targetMonth)
          ? targetMonth
          : undefined;
      const sel = requestedDate
        ? dateRangeJst(requestedDate)
        : requestedMonth
          ? monthRangeJst(requestedMonth)
          : selectedRange();
      if (!sel) {
        postPrintIds([], 'no-range');
        return;
      }
      // 件数表示と同じく、検索条件テンプレート（カテゴリ・日付の絞り込み方など）を
      // 使い、店舗(tenantId)だけ全店舗に差し替える。これで画面の件数と一致する。
      // 最終的なカテゴリ＝ペットホテル絞りは ISOLATED 側が詳細の category で担保。
      // 日付指定時は画面の絞り込みを引き継がず、その日の全予約を対象にする。
      const template =
        requestedDate || requestedMonth ? {} : (lastSearchBody ?? {});
      console.info('[cheriee-karte] 印刷 検索テンプレート', template);
      const ids = new Set<string>();
      for (const t of TENANTS) {
        try {
          const body = JSON.stringify({
            sort: 'CREATED',
            ...template,
            tenantId: t.id, // 店舗だけ差し替え
            start: sel.start, // 期間は表示中で上書き
            end: sel.end,
            page: 1,
            size: 500,
          });
          const res = await origFetch(
            `https://api.cheriee.jp/v2/companies/${companyId}/schedules/search`,
            {
              method: 'POST',
              headers: {
                Authorization: token,
                'Accept-Language': 'ja',
                'Content-Type': 'application/json',
              },
              body,
            },
          );
          if (!res.ok) continue;
          for (const id of extractListIds(await res.json())) ids.add(id);
        } catch {
          /* 1店舗失敗しても続行 */
        }
      }
      console.info(
        `[cheriee-karte] 印刷対象収集: 全${TENANTS.length}店舗 ${ids.size}件（期間 ${sel.start}..${sel.end}）`,
      );
      // 検索APIは指定日に滞在中の予約も返すため、日付指定時は UI 側で
      // startedAt（チェックイン日）を照合できるよう対象日も渡す。
      postPrintIds(
        [...ids],
        undefined,
        requestedDate,
        requestedMonth,
        output,
      );
    }

    let schoolBusy = false;
    async function gatherSchool(request: SchoolRequest): Promise<void> {
      const respond = (result: Omit<SchoolResult, 'source' | 'type' | 'requestId'>) =>
        window.postMessage({ source: KARTE_MESSAGE_SOURCE, type: 'school-result', requestId: request.requestId, ...result }, ORIGIN);
      if (schoolBusy) { respond({ error: '別のスクール集計を実行中です。しばらく待って再度お試しください。' }); return; }
      if (!validSchoolOptions(request.options)) { respond({ error: '集計期間が正しくありません。' }); return; }
      const token = lastAuth;
      const companyId = lastCompanyId;
      if (!token || !companyId) { respond({ error: '認証情報がありません。予約一覧を再読み込みしてください。' }); return; }
      schoolBusy = true;
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 300_000);
      try {
        const headers = { Authorization: token, 'Accept-Language': 'ja', 'Content-Type': 'application/json' };
        const base = `https://api.cheriee.jp/v2/companies/${companyId}/schedules`;
        const ids = new Set<string>();
        for (let page = 1; ; page++) {
          if (page > 1000) throw new Error('取得件数が多すぎます。集計期間を短くしてください。');
          const res = await origFetch(`${base}/search`, {
            method: 'POST', headers, signal: controller.signal,
            body: JSON.stringify({ sort: 'CREATED', tenantId: 'e1ac2ad2-9c78-4bf8-a2a0-6579878fd8e5', start: `${request.options.start}T00:00:00+09:00`, end: `${request.options.end}T23:59:59+09:00`, page, size: 500 }),
          });
          if (!res.ok) throw new Error('予約一覧の取得に失敗しました。再読み込み後にお試しください。');
          const data: unknown = await res.json();
          const arrays = Array.isArray(data) ? data : data && typeof data === 'object'
            ? ['data', 'schedules', 'items', 'results', 'rows', 'list'].map(k => (data as Record<string, unknown>)[k]).find(Array.isArray) : undefined;
          if (!Array.isArray(arrays)) throw new Error('予約一覧の形式を確認できませんでした。');
          const pageIds = extractListIds(arrays);
          if (arrays.length !== pageIds.length) throw new Error('予約IDを読み取れないため集計を中止しました。');
          if (!pageIds.length) break;
          const previous = ids.size;
          pageIds.forEach(id => ids.add(id));
          if (ids.size === previous) throw new Error('次ページを取得できませんでした。正確な集計のため処理を中止しました。');
        }
        const queue = [...ids];
        const schedules: CherieeScheduleResponse[] = [];
        await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
          for (;;) {
            const id = queue.shift();
            if (!id) return;
            const res = await origFetch(`${base}/${id}`, { headers, signal: controller.signal });
            if (!res.ok) throw new Error('予約詳細を取得できませんでした。集計結果は表示せず中止しました。');
            const s = await res.json() as CherieeScheduleResponse;
            if (!s || typeof s !== 'object' || !s.category) throw new Error('予約詳細の形式を確認できませんでした。');
            schedules.push({ ...s, id: Number(id) });
          }
        }));
        const report = countSchoolVisits(schedules, request.options);
        if (report.unidentified) throw new Error(`${report.unidentified}件の予約で犬のIDが取得できず、正確な集計ができませんでした。`);
        const balancesAt = Date.now();
        const animals = report.rows.slice();
        await Promise.all(Array.from({ length: Math.min(5, animals.length) }, async () => {
          for (;;) {
            const row = animals.shift();
            if (!row) return;
            const res = await origFetch(
              `https://api.cheriee.jp/v2/companies/${companyId}/animals/${encodeURIComponent(row.animalId)}/contracts`,
              { headers, signal: controller.signal },
            );
            if (!res.ok) throw new Error('チケット残高を取得できませんでした。再度集計をお試しください。');
            row.remaining = remainingSchoolTickets(await res.json(), row.animalId, balancesAt);
          }
        }));
        report.balanceAsOf = new Date(balancesAt).toISOString();
        respond({ report });
      } catch (error) {
        respond({ error: controller.signal.aborted ? '取得がタイムアウトしました。期間を短くして再度お試しください。' : error instanceof Error ? error.message : '集計に失敗しました。' });
      } finally {
        controller.abort();
        clearTimeout(timer);
        schoolBusy = false;
      }
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== ORIGIN) return;
      if (event.data?.source === KARTE_MESSAGE_SOURCE && event.data.type === 'staff-names-request') {
        for (const [companyId, names] of staffNamesByCompany) {
          postStaffNames(companyId, names);
        }
        return;
      }
      if (event.data?.source === KARTE_MESSAGE_SOURCE && event.data.type === 'school-request' && typeof event.data.requestId === 'string') {
        void gatherSchool(event.data);
        return;
      }
      if (isFetchRequestMessage(event.data)) {
        void refetch(event.data.ids);
        return;
      }
      if (isTodayCountsRequestMessage(event.data)) {
        void computeCounts();
        return;
      }
      if (isGatherPrintRequestMessage(event.data)) {
        void gatherForPrint(
          event.data.targetDate,
          event.data.targetMonth,
          event.data.output === 'reservation-table'
            ? 'reservation-table'
            : 'karte',
        );
        return;
      }
    });
  },
});
