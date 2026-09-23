import {
  isScheduleCapturedMessage,
  isScheduleListMessage,
  isTodayCountsMessage,
  isRangeCapturedMessage,
  isPrintIdsMessage,
  isFetchDoneMessage,
  type ScheduleCapturedMessage,
  type FetchRequestMessage,
  type TodayCountsRequestMessage,
  type GatherPrintRequestMessage,
  type CountGroup,
  KARTE_MESSAGE_SOURCE,
} from '@/lib/types';
import { mapResponseToKarte, type Karte } from '@/lib/mapResponseToKarte';
import { renderKarte, renderKartes } from '@/lib/renderKarte';
import { renderReservationTable } from '@/lib/renderReservationTable';
import { openSchoolAttendanceDialog } from '@/lib/schoolAttendanceDialog';

/**
 * ISOLATEDワールド。interceptor(MAIN) が横取りしたレスポンスを受信してキャッシュし、
 * 予約に「🖨 印刷」「🖨 全て印刷」ボタンを出す。
 *
 * - 単票印刷: 現在開いている予約をカルテ印刷。
 * - 全て印刷: 一覧APIで把握した全予約を、未取得分は保存済みトークンで自動再取得して
 *   から、全件チェック済みの選択ダイアログ経由でまとめて印刷。
 *
 * 印刷は非表示 iframe 経由で行い、別ウィンドウを開かず印刷ダイアログのみ出す。
 *
 * 〔要確認①〕ボタン配置: 実DOM未確定のためフローティングを基本、ツールバーにも注入。
 * 〔要確認⑤〕連絡先(PII)掲載: INCLUDE_CONTACT で切替（既定: 掲載）。
 * 〔要確認②〕スタッフ名: STAFF_NAMES に辞書を入れれば ID→名前を解決。空なら ID 表示。
 */
export default defineContentScript({
  matches: ['https://cheriee.biz/*'],
  runAt: 'document_end',
  world: 'ISOLATED',
  main() {
    const PREFIX = 'cheriee-karte';
    const INCLUDE_CONTACT = true; // §6 要確認⑤
    const STAFF_NAMES: Record<number, string> = {}; // §5 要確認②
    /** 店舗別件数の表示。不要との要望により停止中（true に戻せば復活）。 */
    const SHOW_COUNTS = false;

    // 読み込み確認用（実機での切り分け）。problemなら DevTools コンソールに出る。
    console.info('[cheriee-karte] content script loaded');

    /** scheduleId → 捕捉メッセージ（詳細データ）。 */
    const cache = new Map<string, ScheduleCapturedMessage>();
    /** 「全て印刷」の対象＝今表示している検索結果（単店舗）。 */
    let listIds: string[] = [];
    let latestId: string | null = null;

    const mapOpts = { staffNames: STAFF_NAMES };

    /** 「全て印刷」で再取得中の状態。null=非実行。received=今回取り直して届いたID。 */
    let pendingFetch: {
      wanted: string[];
      received: Set<string>;
      /** 指定時は、このJST日付にチェックインする予約だけを印刷対象にする。 */
      targetStartDate?: string;
      targetMonth?: string;
      output: 'karte' | 'reservation-table';
    } | null = null;

    /** カテゴリID → 店舗表示名（category.name が空だった場合のフォールバック） */
    const CATEGORY_STORE_LABELS: Record<number, string> = {
      43275: '本店ペットホテル',
      54245: '二子玉ペットホテル',
    };

    /** どの店舗のホテル予約か。category.name を優先し、無ければ category.id で判定 */
    function storeLabelOf(karte: Karte): string {
      if (karte.categoryLabel) return karte.categoryLabel;
      if (karte.categoryId != null) {
        return CATEGORY_STORE_LABELS[karte.categoryId] ?? '';
      }
      return '';
    }

    /** 店舗別件数グループ（本日／選択日）。null=未取得。 */
    let todayCounts: CountGroup[] | null = null;
    let countsTimer: number | null = null;
    let countsRetries = 0;
    let lastRangeKey = '';

    /** MAIN に店舗別件数を依頼（バースト/連続発火をデバウンスして最新の期間で1回） */
    function requestTodayCounts(): void {
      if (!SHOW_COUNTS) return;
      if (countsTimer != null) clearTimeout(countsTimer);
      countsTimer = window.setTimeout(() => {
        countsTimer = null;
        const req: TodayCountsRequestMessage = {
          source: KARTE_MESSAGE_SOURCE,
          type: 'today-counts-request',
        };
        window.postMessage(req, window.location.origin);
      }, 300);
    }

    /** 検索/カレンダーで URL(期間)が変わったら件数を取り直す */
    function maybeRequestCounts(): void {
      const mode = pageMode();
      if (mode !== 'search' && mode !== 'calendar') {
        lastRangeKey = '';
        return;
      }
      const key = window.location.pathname + window.location.search;
      if (key === lastRangeKey) return;
      lastRangeKey = key;
      countsRetries = 0;
      requestTodayCounts();
    }

    /* ───────── 捕捉データ受信 ───────── */
    window.addEventListener('message', (event) => {
      if (event.source !== window) return; // 同一ウィンドウのみ
      if (event.origin !== window.location.origin) return;
      const data = event.data;

      if (isScheduleCapturedMessage(data)) {
        cache.set(data.scheduleId, data); // 最新で上書き（変更が反映される）
        latestId = data.scheduleId;
        if (pendingFetch && pendingFetch.wanted.includes(data.scheduleId)) {
          pendingFetch.received.add(data.scheduleId);
          updateFetchProgress();
        }
        updateButtons();
        return;
      }
      if (isScheduleListMessage(data)) {
        // 現在表示中の検索結果で置き換える（古い検索を引きずらない）＝印刷の対象
        listIds = data.ids.slice();
        updateButtons();
        return;
      }
      if (isRangeCapturedMessage(data)) {
        // 検索/カレンダーの表示期間が変わった → 店舗別件数を取り直す
        if (pageMode() === 'search' || pageMode() === 'calendar') {
          requestTodayCounts();
        }
        return;
      }
      if (isTodayCountsMessage(data)) {
        if (data.reason === 'no-token') {
          // トークン/会社ID がまだ揃っていない → 少し待って再試行
          if (countsRetries < 5) {
            countsRetries++;
            window.setTimeout(requestTodayCounts, 1200);
          }
          return;
        }
        countsRetries = 0;
        todayCounts = data.groups;
        renderTodayCounts();
        return;
      }
      if (isPrintIdsMessage(data)) {
        onPrintIdsGathered(
          data.ids,
          data.reason,
          data.targetStartDate,
          data.targetMonth,
          data.output,
        );
        return;
      }
      if (isFetchDoneMessage(data)) {
        finishPrintAll(data.errors, data.reason);
        return;
      }
    });

    /* ───────── 印刷対象（単票）の決定 ─────────
     * URL に数値 scheduleId があり捕捉済みならそれを優先。それ以外は最新の捕捉。 */
    function getTargetId(): string | null {
      const m = /\/schedules\/(\d+)/.exec(window.location.pathname);
      if (m && m[1] && cache.has(m[1])) return m[1];
      return latestId;
    }

    /* ───────── 非表示iframeで印刷（別ウィンドウを開かない） ───────── */
    function printHtml(html: string): void {
      const iframe = document.createElement('iframe');
      Object.assign(iframe.style, {
        position: 'fixed',
        // 幅0のフレームで印刷レイアウトを計算させない。画面外にA4サイズで配置する。
        left: '-10000px',
        top: '0',
        width: '210mm',
        height: '297mm',
        border: '0',
        visibility: 'hidden',
      } satisfies Partial<CSSStyleDeclaration>);
      iframe.setAttribute('aria-hidden', 'true');
      document.body.appendChild(iframe);

      const cleanup = () => {
        // 印刷ダイアログを閉じた後に少し待ってから除去
        window.setTimeout(() => iframe.remove(), 500);
      };

      const doPrint = () => {
        const win = iframe.contentWindow;
        if (!win) {
          iframe.remove();
          return;
        }
        win.addEventListener('afterprint', cleanup, { once: true });
        try {
          win.focus();
          win.print();
        } catch {
          iframe.remove();
          return;
        }
        // afterprint が発火しない環境向けの保険
        window.setTimeout(cleanup, 60_000);
      };

      const doc = iframe.contentWindow?.document;
      if (!doc) {
        iframe.remove();
        return;
      }
      doc.open();
      doc.write(html);
      doc.close();

      if (doc.readyState === 'complete') {
        window.setTimeout(doPrint, 200);
      } else {
        iframe.addEventListener('load', () => window.setTimeout(doPrint, 200));
      }
    }

    /** キャンセル系を含む場合の確認。OKなら true。 */
    function confirmCanceled(kartes: Karte[]): boolean {
      const canceled = kartes.filter((k) => k.canceled);
      if (canceled.length === 0) return true;
      const names =
        canceled.map((k) => k.animalName || '(名称不明)').join('、') || '';
      return confirm(
        `キャンセル系ステータスの予約が ${canceled.length} 件含まれます（${names}）。\nそのまま印刷しますか？`,
      );
    }

    /* ───────── 単票印刷 ───────── */
    function printSingle(): void {
      const id = getTargetId();
      const captured = id ? cache.get(id) : undefined;
      if (!captured) {
        alert(
          '印刷対象の予約データを取得できていません。\n予約を開いてから印刷してください。',
        );
        return;
      }
      const karte = mapResponseToKarte(captured.data, mapOpts);
      if (!confirmCanceled([karte])) return;
      printHtml(renderKarte(karte, { includeContact: INCLUDE_CONTACT }));
    }

    /* ───────── 一括印刷 ───────── */
    function printBatch(ids: string[]): void {
      const kartes = ids
        .map((id) => cache.get(id))
        .filter((c): c is ScheduleCapturedMessage => c != null)
        .map((c) => mapResponseToKarte(c.data, mapOpts));
      if (kartes.length === 0) return;
      if (!confirmCanceled(kartes)) return;
      printHtml(renderKartes(kartes, { includeContact: INCLUDE_CONTACT }));
    }

    /* ───────── 「全て印刷」: 一覧の全予約を対象に ─────────
     * 一覧で把握した全ID＋開いた予約をまとめて対象とし、未取得分は MAIN に
     * 再取得を依頼。揃ったら全件チェック済みの選択ダイアログを開く。 */
    function allTargetIds(): string[] {
      // 一覧を捕捉していればそれ（＝現在の検索結果）を対象に。
      // まだ一覧が無ければ、開いた予約（キャッシュ）を対象にフォールバック。
      return listIds.length > 0 ? listIds.slice() : Array.from(cache.keys());
    }

    /**
     * 「全て印刷」: 現在の絞り込みに関係なく、表示中の期間で全店舗の予約を集め、
     * カテゴリ＝ペットホテルのものだけを印刷する。
     * (1) MAIN に全店舗・期間のID収集を依頼 → (2) 詳細を取得 →
     * (3) category がホテルのものに絞って選択ダイアログ。
     */
    let gathering = false;

    function startPrintAll(targetDate?: string): void {
      if (pendingFetch || gathering) return;
      gathering = true;
      showFetchProgress();
      setProgressText(
        targetDate
          ? `印刷対象を集計中…（全店舗・ペットホテル・${targetDate}チェックイン）`
          : '印刷対象を集計中…（全店舗・ペットホテル）',
      );
      const req: GatherPrintRequestMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'gather-print-request',
        output: 'karte',
        ...(targetDate ? { targetDate } : {}),
      };
      window.postMessage(req, window.location.origin);
      window.setTimeout(() => {
        if (gathering) {
          gathering = false;
          hideFetchProgress();
          alert('印刷対象の集計がタイムアウトしました。もう一度お試しください。');
        }
      }, 30_000);
    }

    function startReservationTable(targetMonth: string): void {
      if (pendingFetch || gathering) return;
      gathering = true;
      showFetchProgress();
      setProgressText(
        `予約表を集計中…（全店舗・ペットホテル・${targetMonth}）`,
      );
      const req: GatherPrintRequestMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'gather-print-request',
        output: 'reservation-table',
        targetMonth,
      };
      window.postMessage(req, window.location.origin);
      window.setTimeout(() => {
        if (gathering) {
          gathering = false;
          hideFetchProgress();
          alert('予約表の集計がタイムアウトしました。もう一度お試しください。');
        }
      }, 30_000);
    }

    /** カレンダー画面用の日付選択。初期値は本日(JST)。 */
    function openPrintDateDialog(): void {
      document.getElementById(`${PREFIX}-date-dialog`)?.remove();

      const overlay = document.createElement('div');
      overlay.id = `${PREFIX}-date-dialog`;
      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        background: 'rgba(0,0,0,.4)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      } satisfies Partial<CSSStyleDeclaration>);

      const form = document.createElement('form');
      Object.assign(form.style, {
        width: 'min(360px, 90vw)',
        padding: '20px',
        borderRadius: '10px',
        background: '#fff',
        boxShadow: '0 8px 30px rgba(0,0,0,.35)',
        fontFamily: '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif',
        color: '#111',
      } satisfies Partial<CSSStyleDeclaration>);

      const title = document.createElement('div');
      title.textContent = 'チェックイン日を選択';
      Object.assign(title.style, { fontSize: '16px', fontWeight: '700' });

      const note = document.createElement('div');
      note.textContent = '選択した日にチェックインするホテル予約だけを印刷します。';
      Object.assign(note.style, {
        marginTop: '6px',
        color: '#666',
        fontSize: '12px',
      });

      const input = document.createElement('input');
      input.type = 'date';
      input.required = true;
      input.value = jstDateOf(new Date().toISOString()) ?? '';
      Object.assign(input.style, {
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        marginTop: '16px',
        padding: '9px 10px',
        border: '1px solid #ccc',
        borderRadius: '6px',
        fontSize: '15px',
      } satisfies Partial<CSSStyleDeclaration>);

      const actions = document.createElement('div');
      Object.assign(actions.style, {
        display: 'flex',
        justifyContent: 'flex-end',
        gap: '8px',
        marginTop: '18px',
      } satisfies Partial<CSSStyleDeclaration>);

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'キャンセル';
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.textContent = '予約を表示';
      for (const button of [cancel, submit]) {
        Object.assign(button.style, {
          padding: '8px 14px',
          border: '1px solid #ccc',
          borderRadius: '6px',
          background: '#fff',
          cursor: 'pointer',
          fontSize: '13px',
        } satisfies Partial<CSSStyleDeclaration>);
      }
      Object.assign(submit.style, {
        borderColor: '#2b7de9',
        background: '#2b7de9',
        color: '#fff',
        fontWeight: '600',
      });

      const close = () => overlay.remove();
      cancel.addEventListener('click', close);
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!input.value) return;
        const selectedDate = input.value;
        close();
        startPrintAll(selectedDate);
      });

      actions.append(cancel, submit);
      form.append(title, note, input, actions);
      overlay.appendChild(form);
      document.body.appendChild(overlay);
      input.focus();
    }

    /** 月間の「ホテル予約表と送迎」を作る対象月選択。 */
    function openReservationMonthDialog(): void {
      document.getElementById(`${PREFIX}-month-dialog`)?.remove();

      const overlay = document.createElement('div');
      overlay.id = `${PREFIX}-month-dialog`;
      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        background: 'rgba(0,0,0,.4)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      } satisfies Partial<CSSStyleDeclaration>);

      const form = document.createElement('form');
      Object.assign(form.style, {
        width: 'min(360px, 90vw)',
        padding: '20px',
        borderRadius: '10px',
        background: '#fff',
        boxShadow: '0 8px 30px rgba(0,0,0,.35)',
        fontFamily: '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif',
        color: '#111',
      } satisfies Partial<CSSStyleDeclaration>);

      const title = document.createElement('div');
      title.textContent = '予約表の対象月を選択';
      Object.assign(title.style, { fontSize: '16px', fontWeight: '700' });

      const note = document.createElement('div');
      note.textContent = '選択した月にチェックインするホテル予約を一覧印刷します。';
      Object.assign(note.style, {
        marginTop: '6px',
        color: '#666',
        fontSize: '12px',
      });

      const input = document.createElement('input');
      input.type = 'month';
      input.required = true;
      input.value = (jstDateOf(new Date().toISOString()) ?? '').slice(0, 7);
      Object.assign(input.style, {
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        marginTop: '16px',
        padding: '9px 10px',
        border: '1px solid #ccc',
        borderRadius: '6px',
        fontSize: '15px',
      } satisfies Partial<CSSStyleDeclaration>);

      const actions = document.createElement('div');
      Object.assign(actions.style, {
        display: 'flex',
        justifyContent: 'flex-end',
        gap: '8px',
        marginTop: '18px',
      } satisfies Partial<CSSStyleDeclaration>);
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'キャンセル';
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.textContent = '予約表を作成';
      for (const button of [cancel, submit]) {
        Object.assign(button.style, {
          padding: '8px 14px',
          border: '1px solid #ccc',
          borderRadius: '6px',
          background: '#fff',
          cursor: 'pointer',
          fontSize: '13px',
        } satisfies Partial<CSSStyleDeclaration>);
      }
      Object.assign(submit.style, {
        borderColor: '#6d28d9',
        background: '#6d28d9',
        color: '#fff',
        fontWeight: '600',
      });

      const close = () => overlay.remove();
      cancel.addEventListener('click', close);
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!input.value) return;
        const selectedMonth = input.value;
        close();
        startReservationTable(selectedMonth);
      });

      actions.append(cancel, submit);
      form.append(title, note, input, actions);
      overlay.appendChild(form);
      document.body.appendChild(overlay);
      input.focus();
    }

    /** MAIN から全店舗・期間のIDが返ってきた → 詳細取得を開始 */
    function onPrintIdsGathered(
      ids: string[],
      reason?: 'no-token' | 'no-range',
      targetStartDate?: string,
      targetMonth?: string,
      output: 'karte' | 'reservation-table' = 'karte',
    ): void {
      if (!gathering) return;
      gathering = false;
      if (reason === 'no-token') {
        hideFetchProgress();
        alert(
          '認証情報を取得できませんでした。\n一覧を再読み込みしてから、もう一度お試しください。',
        );
        return;
      }
      if (reason === 'no-range') {
        hideFetchProgress();
        alert(
          '対象期間を取得できませんでした。\n予約の検索（その日など）を表示してから「ホテル予約印刷」を押してください。',
        );
        return;
      }
      if (ids.length === 0) {
        hideFetchProgress();
        alert('対象期間の予約が見つかりませんでした。');
        return;
      }
      pendingFetch = {
        wanted: ids,
        received: new Set(),
        targetStartDate,
        targetMonth,
        output,
      };
      updateFetchProgress();
      const req: FetchRequestMessage = {
        source: KARTE_MESSAGE_SOURCE,
        type: 'fetch-request',
        ids,
      };
      window.postMessage(req, window.location.origin);
      window.setTimeout(
        () => {
          if (pendingFetch) finishPrintAll(0);
        },
        Math.max(60_000, ids.length * 1_500),
      );
    }

    function finishPrintAll(errors: number, reason?: 'no-token'): void {
      if (!pendingFetch) return;
      const targetIds = pendingFetch.wanted.slice();
      const targetStartDate = pendingFetch.targetStartDate;
      const targetMonth = pendingFetch.targetMonth;
      const output = pendingFetch.output;
      const got = pendingFetch.received.size;
      pendingFetch = null;
      hideFetchProgress();
      if (reason === 'no-token') {
        alert(
          '予約データの再取得に必要な認証情報を取得できませんでした。\n一度どれか予約を開く／一覧を再読み込みしてから、もう一度お試しください。',
        );
        return;
      }
      if (got === 0 && errors > 0) {
        alert(
          '最新データの取得に失敗しました（認証の期限切れの可能性）。\n一覧を再読み込みしてから、もう一度お試しください。',
        );
        return;
      }
      if (errors > 0) {
        console.warn(`[cheriee-karte] 再取得に ${errors} 件失敗しました`);
      }
      // カテゴリ＝ペットホテル（マッピングで「ホテル」）のものだけに絞る。
      // 日付指定時は、検索APIが「その日に滞在中」の予約も返すため、startedAt の
      // JST日付が指定日と一致する予約（＝指定日チェックイン）だけを残す。
      const hotelIds = targetIds.filter((id) => {
        const c = cache.get(id);
        const karte = c ? mapResponseToKarte(c.data, mapOpts) : null;
        return (
          !!c &&
          karte?.category === 'ホテル' &&
          (output !== 'reservation-table' || !karte.canceled) &&
          (!targetStartDate || jstDateOf(c.data.startedAt) === targetStartDate) &&
          (!targetMonth || jstDateOf(c.data.startedAt)?.startsWith(targetMonth))
        );
      });
      if (hotelIds.length === 0) {
        alert(
          targetStartDate
            ? '指定日にチェックインするペットホテル予約が見つかりませんでした。'
            : targetMonth
              ? '対象月にチェックインするペットホテル予約が見つかりませんでした。'
            : '対象期間にペットホテルの予約が見つかりませんでした。',
        );
        return;
      }
      if (output === 'reservation-table' && targetMonth) {
        const entries = hotelIds.map((id) => {
          const captured = cache.get(id)!;
          const karte = mapResponseToKarte(captured.data, mapOpts);
          return {
            schedule: captured.data,
            store: storeLabelOf(karte),
            categoryId: karte.categoryId,
          };
        });
        printHtml(renderReservationTable(targetMonth, entries));
        return;
      }
      openBatchDialog(hotelIds);
    }

    /** ISO日時をJSTの YYYY-MM-DD に変換する。 */
    function jstDateOf(value: string | undefined): string | null {
      if (!value) return null;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return null;
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const get = (type: string) =>
        parts.find((part) => part.type === type)?.value ?? '';
      return `${get('year')}-${get('month')}-${get('day')}`;
    }

    /* 取得中の進捗オーバーレイ */
    function showFetchProgress(): void {
      document.getElementById(`${PREFIX}-progress`)?.remove();
      const overlay = document.createElement('div');
      overlay.id = `${PREFIX}-progress`;
      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        background: 'rgba(0,0,0,.4)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      } satisfies Partial<CSSStyleDeclaration>);
      const box = document.createElement('div');
      box.id = `${PREFIX}-progress-box`;
      Object.assign(box.style, {
        background: '#fff',
        padding: '20px 28px',
        borderRadius: '10px',
        boxShadow: '0 8px 30px rgba(0,0,0,.35)',
        fontFamily:
          '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif',
        fontSize: '14px',
        color: '#111',
      } satisfies Partial<CSSStyleDeclaration>);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      updateFetchProgress();
    }

    function setProgressText(text: string): void {
      const box = document.getElementById(`${PREFIX}-progress-box`);
      if (box) box.textContent = text;
    }

    function updateFetchProgress(): void {
      if (!pendingFetch) return;
      const total = pendingFetch.wanted.length;
      const done = pendingFetch.received.size;
      setProgressText(`予約データを取得中… ${done} / ${total}`);
    }

    function hideFetchProgress(): void {
      document.getElementById(`${PREFIX}-progress`)?.remove();
    }

    /* ───────── 一括印刷の選択ダイアログ ─────────
     * 対象は「今回の検索結果」(targetIds)に限定する。cache 全体ではないので、
     * 検索を切り替えても前回ぶんが混ざらない。 */
    function openBatchDialog(targetIds: string[] = allTargetIds()): void {
      // 今回の対象のうち、データが取得できているものだけ表示
      const ids = targetIds.filter((id) => cache.has(id));
      if (ids.length === 0) {
        alert(
          '印刷できる予約データがありません。\n一覧を再読み込みしてから、もう一度お試しください。',
        );
        return;
      }
      // 既存ダイアログがあれば閉じる
      document.getElementById(`${PREFIX}-dialog`)?.remove();

      const overlay = document.createElement('div');
      overlay.id = `${PREFIX}-dialog`;
      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        background: 'rgba(0,0,0,.4)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      } satisfies Partial<CSSStyleDeclaration>);

      const panel = document.createElement('div');
      Object.assign(panel.style, {
        background: '#fff',
        width: 'min(760px, 94vw)',
        maxHeight: '82vh',
        borderRadius: '10px',
        boxShadow: '0 8px 30px rgba(0,0,0,.35)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily:
          '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif',
        color: '#111',
      } satisfies Partial<CSSStyleDeclaration>);

      const header = document.createElement('div');
      header.textContent = `ホテル予約印刷 — ${ids.length}件から選択`;
      Object.assign(header.style, {
        padding: '14px 18px',
        fontSize: '15px',
        fontWeight: '700',
        borderBottom: '1px solid #eee',
      } satisfies Partial<CSSStyleDeclaration>);

      const list = document.createElement('div');
      Object.assign(list.style, {
        padding: '8px 18px',
        overflowY: 'auto',
        flex: '1',
      } satisfies Partial<CSSStyleDeclaration>);

      const checkboxes: HTMLInputElement[] = [];
      // 今回の対象IDのみ（cache 全体ではない）。店舗→期間でソートして並べる。
      const entries = ids
        .map((id) => {
          const captured = cache.get(id)!;
          const karte = mapResponseToKarte(captured.data, mapOpts);
          return { id, karte, store: storeLabelOf(karte) };
        })
        .sort(
          (a, b) =>
            a.store.localeCompare(b.store) ||
            (a.karte.period || '').localeCompare(b.karte.period || ''),
        );

      // 見出しに店舗別の内訳を出す（例「本店ペットホテル 5件・二子玉ペットホテル 3件」）
      const storeCounts = new Map<string, number>();
      for (const e of entries) {
        if (e.store) storeCounts.set(e.store, (storeCounts.get(e.store) ?? 0) + 1);
      }
      if (storeCounts.size > 0) {
        const breakdown = [...storeCounts.entries()]
          .map(([name, n]) => `${name} ${n}件`)
          .join('・');
        const sub = document.createElement('div');
        sub.textContent = breakdown;
        Object.assign(sub.style, {
          fontSize: '12px',
          fontWeight: '400',
          color: '#666',
          marginTop: '2px',
        } satisfies Partial<CSSStyleDeclaration>);
        header.appendChild(sub);
      }

      // キャンセル系が含まれる場合は「除外している」旨の注意書きを出す
      const canceledCount = entries.filter((e) => e.karte.canceled).length;
      let notice: HTMLElement | null = null;
      if (canceledCount > 0) {
        notice = document.createElement('div');
        notice.textContent =
          `⚠ キャンセルになっている予約 ${canceledCount}件は選択から除外しています。` +
          '印刷したい場合は手動でチェックしてください。';
        Object.assign(notice.style, {
          padding: '8px 18px',
          fontSize: '12px',
          color: '#8a5a00',
          background: '#fff7e6',
          borderBottom: '1px solid #f0e0c0',
        } satisfies Partial<CSSStyleDeclaration>);
      }

      /** 店舗バッジの色（本店=濃紫 / 二子玉=薄紫 / 不明=グレー） */
      const storeBadgeColor = (store: string): string =>
        store.includes('二子玉')
          ? 'rgb(239, 141, 252)'
          : store.includes('本店')
            ? 'rgb(220, 74, 240)'
            : '#6b7280';

      for (const { id, karte, store } of entries) {
        const row = document.createElement('label');
        Object.assign(row.style, {
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '8px 4px',
          borderBottom: '1px solid #f2f2f2',
          cursor: 'pointer',
          fontSize: '13px',
        } satisfies Partial<CSSStyleDeclaration>);

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        // キャンセル系は手動でチェックした時のみ印刷対象（初期選択・一括選択の対象外）
        cb.checked = !karte.canceled;
        cb.dataset.id = id;
        cb.dataset.store = store; // 店舗別の一括選択で使う
        if (karte.canceled) cb.dataset.canceled = '1';
        checkboxes.push(cb);

        const text = document.createElement('div');
        const title = document.createElement('div');
        const owner = karte.contact.name || '(飼い主名不明)';
        title.textContent =
          `${owner}` +
          `${karte.animalName ? `　／　${karte.animalName}` : ''}` +
          `${karte.breed ? `（${karte.breed}）` : ''}` +
          `${karte.canceled ? ' ⚠キャンセル' : ''}`;
        title.style.fontWeight = '600';
        if (store) {
          const badge = document.createElement('span');
          badge.textContent = store;
          Object.assign(badge.style, {
            display: 'inline-block',
            padding: '1px 8px',
            marginRight: '8px',
            borderRadius: '999px',
            fontSize: '11px',
            fontWeight: '700',
            color: '#fff',
            background: storeBadgeColor(store),
            verticalAlign: 'middle',
          } satisfies Partial<CSSStyleDeclaration>);
          title.prepend(badge);
        }
        const sub = document.createElement('div');
        sub.textContent =
          `${karte.period || '期間不明'}　${karte.code ? `予約番号 ${karte.code}` : ''}`;
        Object.assign(sub.style, { color: '#666', fontSize: '11px' });
        text.append(title, sub);

        row.append(cb, text);
        list.appendChild(row);
      }

      const footer = document.createElement('div');
      Object.assign(footer.style, {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '8px',
        padding: '12px 18px',
        borderTop: '1px solid #eee',
      } satisfies Partial<CSSStyleDeclaration>);

      const mkBtn = (label: string, primary = false): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        Object.assign(b.style, {
          padding: '8px 14px',
          fontSize: '13px',
          borderRadius: '6px',
          cursor: 'pointer',
          border: primary ? 'none' : '1px solid #ccc',
          background: primary ? '#2b7de9' : '#fff',
          color: primary ? '#fff' : '#333',
          fontWeight: primary ? '600' : '400',
        } satisfies Partial<CSSStyleDeclaration>);
        return b;
      };

      const selectAll = mkBtn('全選択');
      const deselectAll = mkBtn('全解除');
      const selectHonten = mkBtn('本店だけ選択');
      const selectFutako = mkBtn('二子玉だけ選択');
      // 店舗バッジと同じ色で塗って対応が分かるようにする
      Object.assign(selectHonten.style, {
        background: 'rgb(220, 74, 240)',
        borderColor: 'rgb(220, 74, 240)',
        color: '#fff',
        fontWeight: '600',
      } satisfies Partial<CSSStyleDeclaration>);
      Object.assign(selectFutako.style, {
        background: 'rgb(239, 141, 252)',
        borderColor: 'rgb(239, 141, 252)',
        color: '#fff',
        fontWeight: '600',
      } satisfies Partial<CSSStyleDeclaration>);
      const spacer = document.createElement('div');
      spacer.style.flex = '1';
      const cancelBtn = mkBtn('キャンセル');
      const printBtn = mkBtn('印刷', true);

      const updatePrintLabel = () => {
        const n = checkboxes.filter((c) => c.checked).length;
        printBtn.textContent = `印刷（${n}件）`;
        printBtn.disabled = n === 0;
        printBtn.style.opacity = n === 0 ? '0.5' : '1';
      };
      /** 一括選択でキャンセル系を除外する判定 */
      const isCanceledCb = (c: HTMLInputElement) => c.dataset.canceled === '1';
      checkboxes.forEach((c) => c.addEventListener('change', updatePrintLabel));
      selectAll.addEventListener('click', () => {
        checkboxes.forEach((c) => (c.checked = !isCanceledCb(c)));
        updatePrintLabel();
      });
      deselectAll.addEventListener('click', () => {
        checkboxes.forEach((c) => (c.checked = false));
        updatePrintLabel();
      });
      /** 指定した店舗名を含む予約だけをチェック状態にする（キャンセル系は除く） */
      const selectOnlyStore = (match: string) => {
        checkboxes.forEach(
          (c) =>
            (c.checked =
              !isCanceledCb(c) && (c.dataset.store ?? '').includes(match)),
        );
        updatePrintLabel();
      };
      selectHonten.addEventListener('click', () => selectOnlyStore('本店'));
      selectFutako.addEventListener('click', () => selectOnlyStore('二子玉'));

      const close = () => overlay.remove();
      cancelBtn.addEventListener('click', close);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
      });
      printBtn.addEventListener('click', () => {
        const ids = checkboxes.filter((c) => c.checked).map((c) => c.dataset.id!);
        close();
        printBatch(ids);
      });

      footer.append(
        selectAll,
        deselectAll,
        selectHonten,
        selectFutako,
        spacer,
        cancelBtn,
        printBtn,
      );
      panel.append(header, ...(notice ? [notice] : []), list, footer);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
      updatePrintLabel();
    }

    /* ───────── フローティングボタン群 ───────── */
    function ensureButtons(): void {
      if (document.getElementById(`${PREFIX}-fab`)) return;

      const container = document.createElement('div');
      container.id = `${PREFIX}-fab`;
      Object.assign(container.style, {
        position: 'fixed',
        right: '20px',
        bottom: '20px',
        zIndex: '2147483646',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        alignItems: 'flex-end',
      } satisfies Partial<CSSStyleDeclaration>);

      const style = (b: HTMLButtonElement, primary: boolean) =>
        Object.assign(b.style, {
          padding: primary ? '10px 16px' : '8px 14px',
          fontSize: primary ? '14px' : '13px',
          fontWeight: '600',
          color: primary ? '#fff' : '#2b7de9',
          background: primary ? '#2b7de9' : '#fff',
          border: primary ? 'none' : '1px solid #2b7de9',
          borderRadius: '24px',
          boxShadow: '0 2px 8px rgba(0,0,0,.25)',
          cursor: 'pointer',
        } satisfies Partial<CSSStyleDeclaration>);

      const batchBtn = document.createElement('button');
      batchBtn.id = `${PREFIX}-batch`;
      batchBtn.type = 'button';
      batchBtn.textContent = '🖨 ホテル予約印刷';
      batchBtn.title = '一覧の全予約をまとめて印刷します（未取得分は自動取得）';
      style(batchBtn, false);
      batchBtn.addEventListener('click', () => {
        if (pageMode() === 'calendar') openPrintDateDialog();
        else startPrintAll();
      });

      const tableBtn = document.createElement('button');
      tableBtn.id = `${PREFIX}-reservation-table`;
      tableBtn.type = 'button';
      tableBtn.textContent = '🗓 予約表印刷';
      tableBtn.title = '月間のホテル予約表（IN・OUT・送迎・備考）を印刷します';
      style(tableBtn, false);
      Object.assign(tableBtn.style, {
        color: '#6d28d9',
        borderColor: '#6d28d9',
      });
      tableBtn.addEventListener('click', openReservationMonthDialog);

      const singleBtn = document.createElement('button');
      singleBtn.id = `${PREFIX}-single`;
      singleBtn.type = 'button';
      singleBtn.textContent = '🖨 カルテ印刷';
      singleBtn.title = 'この予約をご予約カルテ形式で印刷します';
      style(singleBtn, true);
      singleBtn.addEventListener('click', printSingle);

      const schoolBtn = document.createElement('button');
      schoolBtn.id = `${PREFIX}-school`;
      schoolBtn.type = 'button';
      schoolBtn.textContent = 'スクール来店回数';
      style(schoolBtn, false);
      schoolBtn.addEventListener('click', () => openSchoolAttendanceDialog(printHtml));
      container.append(schoolBtn, tableBtn, batchBtn, singleBtn);
      document.body.appendChild(container);
      updateButtons();
    }

    function updateButtons(): void {
      const single = document.getElementById(
        `${PREFIX}-single`,
      ) as HTMLButtonElement | null;
      if (single) {
        const hasTarget = getTargetId() != null;
        single.disabled = !hasTarget;
        single.style.opacity = hasTarget ? '1' : '0.5';
        single.style.cursor = hasTarget ? 'pointer' : 'not-allowed';
      }
      const batch = document.getElementById(
        `${PREFIX}-batch`,
      ) as HTMLButtonElement | null;
      if (batch) {
        // 全店舗・ペットホテルで印刷するため、検索結果の件数は出さない
        batch.textContent =
          pageMode() === 'calendar'
            ? '🖨 ホテル予約印刷（日付指定）'
            : '🖨 ホテル予約印刷';
      }
    }

    /* ───────── ツールバー注入（ネイティブ風） ─────────
     * cheriee のページ見出しツールバー（新規予約／ダウンロード／編集 等の行）に、
     * 同じマークアップ・クラスの「印刷」ボタンを並べる。
     *   - 一覧/検索ツールバー（新規予約・ダウンロード） → 「全て印刷」
     *   - 詳細ツールバー（編集 等）                     → 「印刷」（単票）
     * FontAwesome は cheriee が読み込み済みのため fa-regular fa-print を使用。 */
    const TB_MARK = `${PREFIX}-tb`;

    function makeNativeButton(
      label: string,
      faIcon: string,
      onClick: () => void,
    ): HTMLElement {
      const wrap = document.createElement('app-action-button');
      wrap.className = `ng-star-inserted ${TB_MARK}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      // ネイティブ（新規予約/ダウンロード）と同一クラス
      btn.className =
        'mat-mdc-tooltip-trigger flex flex-row items-center justify-center ' +
        'gap-1 font-medium duration-300 whitespace-nowrap outline-0 ' +
        'bg-transparent border border-transparent hover:bg-gray-900 ' +
        'hover:bg-opacity-5 min-w-20 px-1 py-2 rounded sm:min-w-24 ' +
        'text-gray-900 text-sm tracking-tight';

      const icon = document.createElement('app-icon');
      icon.setAttribute('type', 'regular');
      icon.className = 'hidden sm:inline-block';
      const i = document.createElement('i');
      i.className = `inline-block fa-regular ${faIcon}`;
      i.setAttribute('aria-hidden', 'true');
      icon.appendChild(i);

      btn.append(icon, document.createTextNode(label));
      btn.addEventListener('click', onClick);
      wrap.appendChild(btn);
      return wrap;
    }

    /**
     * 現在ページの種別。
     *  - 'search'  : /schedules/search → 「ホテル予約印刷」（表示中の期間）
     *  - 'calendar': /schedules/calendar/... → 「ホテル予約印刷（日付指定）」
     *  - 'detail'  : /schedules/{数値id} → 「カルテ印刷」(単票)
     *  - 'other'   : それ以外 → 何も出さない
     */
    function pageMode(): 'search' | 'calendar' | 'detail' | 'other' {
      const p = window.location.pathname;
      if (/\/schedules\/search(?:[/?#]|$)/.test(p)) return 'search';
      if (/\/schedules\/calendar(?:[/?#]|$)/.test(p)) return 'calendar';
      if (/\/schedules\/\d+(?:[/?#]|$)/.test(p)) return 'detail';
      return 'other';
    }

    /**
     * 見出しツールバー行（新規予約／ダウンロード／編集 等が並ぶ div）を探す。
     * テキストに依存せず、app-page-heading 内の app-action-button の親を使う。
     * 見つからなければラベル一致でフォールバック。
     */
    function findHeadingRow(): HTMLElement | null {
      const heading = document.querySelector('app-page-heading');
      const anchor = heading?.querySelector('app-action-button');
      if (anchor?.parentElement) return anchor.parentElement;

      // フォールバック: 既知ラベルを持つ action-button の親
      const btns = Array.from(
        document.querySelectorAll<HTMLButtonElement>('app-action-button button'),
      );
      const labels = ['新規予約', 'ダウンロード', '編集', '会計', '記録'];
      for (const b of btns) {
        const t = b.textContent?.trim();
        if (t && labels.includes(t)) {
          const wrap = b.closest('app-action-button');
          if (wrap?.parentElement) return wrap.parentElement;
        }
      }
      return null;
    }

    /**
     * 店舗別＋合計の予約数を見出し付近に表示する。
     *  - 検索ページ: 「○件ヒットしました」の横にインライン表示。
     *  - カレンダー: 見出し直下にブロック表示。
     * 対象外ページ・未取得なら撤去。
     */
    function renderTodayCounts(): void {
      const existing = document.getElementById(`${PREFIX}-counts`);
      const mode = pageMode();
      if (
        !SHOW_COUNTS ||
        (mode !== 'search' && mode !== 'calendar') ||
        !todayCounts
      ) {
        existing?.remove();
        return;
      }
      const heading = document.querySelector('app-page-heading');
      if (!heading) return;

      // 字幕（検索:「○件ヒット」/ カレンダー:「○件の予約があります。…表示します。」）の
      // リーフを探し、その親（字幕行）の末尾にぶら下げる＝字幕の横に出る。
      const leaf = Array.from(heading.querySelectorAll<HTMLElement>('div')).find(
        (d) =>
          d.children.length === 0 &&
          /ヒットしました|件の予約|カレンダーに表示|表示します/.test(
            d.textContent ?? '',
          ),
      );
      const inline = !!leaf?.parentElement;
      const container = leaf?.parentElement ?? heading;

      let el = document.getElementById(`${PREFIX}-counts`);
      if (!el || el.parentElement !== container) {
        el?.remove();
        el = document.createElement('span');
        el.id = `${PREFIX}-counts`;
        Object.assign(
          el.style,
          inline
            ? { marginLeft: '8px', fontWeight: '700' }
            : {
                display: 'block',
                marginTop: '4px',
                fontSize: '13px',
                fontWeight: '700',
              },
        );
        container.appendChild(el);
      }

      // グループ（本日／選択日）ごとに色分け。内容が同じなら作り直さない。
      const sig = JSON.stringify(todayCounts);
      if (el.dataset.sig === sig) return;
      el.dataset.sig = sig;
      el.textContent = '';

      const GROUP_COLORS = ['#2b7de9', '#e8730c']; // 本日=青 / 選択日=橙
      const STORE_COLOR = '#374151'; // 店舗名・件数は濃いグレー
      todayCounts.forEach((g, gi) => {
        const color = GROUP_COLORS[gi % GROUP_COLORS.length]!;
        const groupSpan = document.createElement('span');
        groupSpan.style.marginLeft = gi === 0 ? '0' : '14px';

        const label = document.createElement('b');
        label.textContent = `｜${g.label}の予約`;
        label.style.color = color;
        groupSpan.appendChild(label);

        for (const r of g.results) {
          const part = document.createElement('span');
          part.textContent = `　${r.name}: ${r.count ?? '—'}件`;
          part.style.color = STORE_COLOR;
          part.style.fontWeight = '600';
          groupSpan.appendChild(part);
        }

        const total = g.results.reduce((s, r) => s + (r.count ?? 0), 0);
        const tot = document.createElement('b');
        tot.textContent = `　合計: ${total}件`;
        tot.style.color = color;
        groupSpan.appendChild(tot);

        el!.appendChild(groupSpan);
      });
    }

    /** ツールバーへ注入したボタン種別（フローティング表示判断に使う）。null=未注入 */
    type ToolbarCtx = 'all' | 'all-date' | 'single' | null;

    function tryInjectToolbar(): ToolbarCtx {
      const mode = pageMode();
      // 出すべきボタンの種別
      // （search→all / calendar→all-date / detail→single / other→なし）
      const wantCtx: ToolbarCtx =
        mode === 'search'
          ? 'all'
          : mode === 'calendar'
            ? 'all-date'
            : mode === 'detail'
              ? 'single'
              : null;

      const row = findHeadingRow();
      if (!row) return null;

      const existing = Array.from(
        row.querySelectorAll<HTMLElement>(`.${TB_MARK}`),
      );
      // 種別が変わった/不要になったら撤去（SPA遷移でページ種別が変わるため）
      if (existing.some((el) => el.dataset.ctx !== wantCtx)) {
        existing.forEach((el) => el.remove());
      }

      if (wantCtx && !row.querySelector(`.${TB_MARK}`)) {
        const elements =
          wantCtx === 'all'
            ? [
                makeNativeButton('ホテル予約印刷', 'fa-print', () =>
                  startPrintAll(),
                ),
              ]
            : wantCtx === 'all-date'
              ? [
                  makeNativeButton('ホテル予約印刷（日付指定）', 'fa-print', () =>
                    openPrintDateDialog(),
                  ),
                  makeNativeButton('予約表印刷', 'fa-calendar-days', () =>
                    openReservationMonthDialog(),
                  ),
                ]
              : [makeNativeButton('カルテ印刷', 'fa-print', printSingle)];
        if (wantCtx === 'all' || wantCtx === 'all-date') {
          elements.push(makeNativeButton('スクール来店回数', 'fa-print', () => openSchoolAttendanceDialog(printHtml)));
        }
        elements.forEach((el) => {
          el.dataset.ctx = wantCtx;
          row.appendChild(el);
        });
        console.info('[cheriee-karte] ツールバーに印刷ボタンを注入しました', wantCtx);
      }

      const cur = row.querySelector<HTMLElement>(`.${TB_MARK}`);
      return (cur?.dataset.ctx as ToolbarCtx) ?? null;
    }

    /**
     * フローティングはフォールバック。ページ種別に合うボタンだけ、かつ
     * ツールバーに出せなかった時のみ表示する（一括印刷は search/calendar）。
     */
    function syncFloating(injected: ToolbarCtx): void {
      const mode = pageMode();
      const batch = document.getElementById(`${PREFIX}-batch`);
      const table = document.getElementById(`${PREFIX}-reservation-table`);
      const school = document.getElementById(`${PREFIX}-school`);
      const single = document.getElementById(`${PREFIX}-single`);
      if (batch) {
        const wantBatch = mode === 'search' || mode === 'calendar';
        batch.style.display =
          wantBatch && injected !== 'all' && injected !== 'all-date'
            ? ''
            : 'none';
      }
      if (school) {
        school.style.display = (mode === 'calendar' || mode === 'search') && injected !== 'all' && injected !== 'all-date' ? '' : 'none';
      }
      if (table) {
        table.style.display =
          mode === 'calendar' && injected !== 'all-date' ? '' : 'none';
      }
      if (single) {
        single.style.display =
          mode === 'detail' && injected !== 'single' ? '' : 'none';
      }
      const fab = document.getElementById(`${PREFIX}-fab`);
      if (fab) {
        const anyVisible =
          (batch && batch.style.display !== 'none') ||
          (table && table.style.display !== 'none') ||
          (school && school.style.display !== 'none') ||
          (single && single.style.display !== 'none');
        fab.style.display = anyVisible ? 'flex' : 'none';
      }
    }

    /* ───────── 起動 ─────────
     * SPA の再描画でボタンが消えても復活させ、詳細パネルが開いたらツールバー注入。
     *
     * 注意: observer の中で DOM を書き換える（updateButtons の textContent 等）と、
     * その変更自体が再び observer を発火させ無限ループ→ページが固まる。
     * これを防ぐため:
     *   1) 自分のUI内だけの変化は無視する（自己発火カット）
     *   2) rAF でデバウンスし、1フレーム1回に集約する
     */
    // 自分が挿入した要素（カウント表示・フローティング・ダイアログ）内の変化は無視。
    const ownSelector =
      `#${PREFIX}-fab, #${PREFIX}-dialog, #${PREFIX}-date-dialog, ` +
      `#${PREFIX}-month-dialog, #${PREFIX}-school-dialog, #${PREFIX}-progress, #${PREFIX}-counts`;

    function isOwnMutation(record: MutationRecord): boolean {
      const t = record.target;
      const el = t instanceof Element ? t : t.parentElement;
      return !!el && !!el.closest(ownSelector);
    }

    let syncScheduled = false;
    function scheduleSync(): void {
      if (syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(() => {
        syncScheduled = false;
        ensureButtons();
        const injected = tryInjectToolbar();
        updateButtons();
        syncFloating(injected);
        maybeRequestCounts(); // URL(期間)が変わっていれば件数を取り直す
        renderTodayCounts();
      });
    }

    ensureButtons();
    syncFloating(tryInjectToolbar());

    const observer = new MutationObserver((records) => {
      // すべて自分のUI内の変化なら無視（自己ループ防止）
      if (records.every(isOwnMutation)) return;
      scheduleSync();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  },
});
