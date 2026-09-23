import { KARTE_MESSAGE_SOURCE } from './types';
import { renderSchoolReport, validSchoolOptions, type SchoolOptions, type SchoolRequest, type SchoolResult } from './schoolAttendance';

/** 期間・集計条件を選び、集計結果を確認してから印刷する。 */
export function openSchoolAttendanceDialog(print: (html: string) => void): void {
  if (document.getElementById('cheriee-karte-school-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'cheriee-karte-school-dialog';
  dialog.setAttribute('aria-labelledby', 'school-dialog-title');
  // 固定文字列のみ。予約由来の値はエスケープ済みの印刷文書に渡す。
  dialog.innerHTML = `<style>
    #cheriee-karte-school-dialog { inset:0; margin:auto; width:min(1000px,94vw); max-width:94vw; max-height:90vh; padding:0; border:1px solid #dce5e1; border-radius:18px; background:#fff; color:#24352f; font:14px/1.6 Meiryo,sans-serif; box-shadow:0 24px 80px #102b2440; }
    #cheriee-karte-school-dialog[open] { display:flex; flex-direction:column; }
    #cheriee-karte-school-dialog::backdrop { background:rgba(18,35,30,.42); }
    #cheriee-karte-school-dialog * { box-sizing:border-box; }
    #cheriee-karte-school-dialog h2, #cheriee-karte-school-dialog p { margin:0; }
    #cheriee-karte-school-dialog .school-header { padding:24px 28px 20px; border-bottom:1px solid #e5ece8; }
    #cheriee-karte-school-dialog .school-eyebrow { color:#397d67; font-size:11px; font-weight:700; letter-spacing:.14em; margin-bottom:4px; }
    #cheriee-karte-school-dialog h2 { font-size:23px; font-weight:700; line-height:1.4; }
    #cheriee-karte-school-dialog .school-subtitle { color:#64756d; margin-top:6px; font-size:13px; }
    #cheriee-karte-school-dialog .school-body { padding:24px 28px; overflow:auto; min-height:0; }
    #cheriee-karte-school-dialog form { margin:0; padding:18px; background:#f5f8f6; border:1px solid #e1e9e4; border-radius:12px; }
    #cheriee-karte-school-dialog .school-fields { display:grid; grid-template-columns:1.15fr 1fr 1fr auto; gap:14px; align-items:end; }
    #cheriee-karte-school-dialog label { display:block; font-size:12px; font-weight:700; color:#455c50; }
    #cheriee-karte-school-dialog input { display:block; width:100%; min-width:0; height:44px; margin-top:6px; padding:8px 10px; background:#fff; border:1px solid #bfcec5; border-radius:7px; color:#24352f; font:inherit; font-size:14px; color-scheme:light; }
    #cheriee-karte-school-dialog button { appearance:none; display:inline-flex; align-items:center; justify-content:center; min-height:44px; padding:9px 18px; border:1px solid #c9d6ce; border-radius:8px; background:#fff; color:#344e40; font:inherit; font-weight:700; cursor:pointer; white-space:nowrap; }
    #cheriee-karte-school-dialog button.primary { color:#fff; background:#247257; border-color:#247257; }
    #cheriee-karte-school-dialog button:hover:not(:disabled) { background:#eaf2ed; }
    #cheriee-karte-school-dialog button.primary:hover:not(:disabled) { background:#195940; }
    #cheriee-karte-school-dialog button:disabled { opacity:.45; cursor:not-allowed; }
    #cheriee-karte-school-dialog :is(button,input):focus-visible { outline:3px solid #70b8ff; outline-offset:3px; }
    #cheriee-karte-school-dialog .school-help { margin-top:12px; color:#6c7b72; font-size:12px; }
    #cheriee-karte-school-dialog .school-status { display:flex; align-items:center; gap:10px; padding:18px; margin-top:20px; background:#f8faf9; border:1px dashed #cddbd2; border-radius:10px; color:#617269; }
    #cheriee-karte-school-dialog .school-status[data-state="error"] { color:#a13636; border:1px solid #efd0d0; background:#fff5f5; }
    #cheriee-karte-school-dialog .school-status[data-state="success"] { color:#226247; border:1px solid #c4e3d2; background:#f0faf4; }
    #cheriee-karte-school-dialog .school-status[data-state="loading"]::before { content:""; flex-shrink:0; width:18px; height:18px; border:2px solid #ccded3; border-top-color:#247257; border-radius:50%; animation:school-spin .8s linear infinite; }
    @keyframes school-spin { to { transform:rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { #cheriee-karte-school-dialog .school-status::before { animation:none !important; } }
    #cheriee-karte-school-dialog iframe { display:none; width:100%; height:48vh; margin-top:16px; border:1px solid #d8e3dc; border-radius:8px; background:white; }
    #cheriee-karte-school-dialog .school-footer { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:16px 28px; border-top:1px solid #e5ece8; background:#fff; }
    #cheriee-karte-school-dialog .school-footer p { font-size:12px; color:#76847c; }
    #cheriee-karte-school-dialog .school-actions { display:flex; gap:10px; }
    @media (max-width:720px) {
      #cheriee-karte-school-dialog .school-fields { grid-template-columns:1fr 1fr; }
      #cheriee-karte-school-dialog .school-header, #cheriee-karte-school-dialog .school-body { padding:18px; }
      #cheriee-karte-school-dialog .school-footer { padding:14px 18px; flex-wrap:wrap; }
    }
    @media (max-width:420px) { #cheriee-karte-school-dialog .school-fields { grid-template-columns:1fr; } }
  </style>
    <header class="school-header"><p class="school-eyebrow">SCHOOL ATTENDANCE</p><h2 id="school-dialog-title">スクール来店回数</h2>
      <p class="school-subtitle">スクール生徒・学校関連（体験／入学初日）の利用回数を、犬ごとに確認できます。</p></header>
    <div class="school-body">
      <form><div class="school-fields">
        <label>対象月<input name="month" type="month" aria-label="対象月（選ぶと開始日・終了日を自動設定）"></label>
        <label>開始日<input name="start" type="date" required></label>
        <label>終了日<input name="end" type="date" required></label>
        <button class="primary" type="submit">集計する</button>
      </div><p class="school-help">月を選ぶと期間が自動で入ります。日付を直接指定することもできます。</p></form>
      <p class="school-status" role="status" aria-live="polite">対象月を選んで「集計する」を押すと、ここに結果が表示されます。</p>
      <iframe title="スクール来店回数の集計結果" sandbox="allow-same-origin"></iframe>
    </div>
    <footer class="school-footer"><p>結果を確認してから印刷できます。</p><div class="school-actions"><button type="button" data-close>閉じる</button><button class="primary" type="button" data-print disabled>印刷／PDF保存</button></div></footer>`;
  const form = dialog.querySelector('form')!;
  const month = form.elements.namedItem('month') as HTMLInputElement;
  const start = form.elements.namedItem('start') as HTMLInputElement;
  const end = form.elements.namedItem('end') as HTMLInputElement;
  const submit = form.querySelector('button')!;
  const status = dialog.querySelector<HTMLElement>('[role="status"]')!;
  const showStatus = (state: 'loading' | 'error' | 'success', message: string) => {
    status.dataset.state = state;
    status.textContent = message;
  };
  const preview = dialog.querySelector('iframe')!;
  const printButton = dialog.querySelector<HTMLButtonElement>('[data-print]')!;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const applyMonth = () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)) return;
    const [year, number] = month.value.split('-').map(Number);
    const last = new Date(Date.UTC(year!, number!, 0)).getUTCDate();
    start.value = `${month.value}-01`;
    end.value = `${month.value}-${String(last).padStart(2, '0')}`;
  };
  month.value = today.slice(0, 7);
  applyMonth();
  month.addEventListener('change', applyMonth);
  // 手動で日付を変えたときは月指定の表示を解除し、期間との食い違いを防ぐ。
  for (const input of [start, end]) {
    input.addEventListener('input', () => { month.value = ''; });
  }
  let active: { id: string; options: SchoolOptions } | null = null;
  let timer: number | undefined;
  let html = '';
  const unlock = () => {
    submit.disabled = false;
    submit.textContent = '集計する';
    form.removeAttribute('aria-busy');
    for (const input of [month, start, end]) input.disabled = false;
    clearTimeout(timer);
  };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const result = event.data as SchoolResult;
    if (!active || result?.source !== KARTE_MESSAGE_SOURCE || result.type !== 'school-result' || result.requestId !== active.id) return;
    const { options } = active;
    active = null;
    unlock();
    if (result.error || !result.report) {
      showStatus('error', result.error ?? '集計結果を取得できませんでした。');
      return;
    }
    html = renderSchoolReport(result.report, options);
    preview.srcdoc = html;
    preview.style.display = 'block';
    printButton.disabled = false;
    showStatus('success', `${result.report.rows.length}人の集計が完了しました。対象期間・合計回数をご確認ください。`);
  };
  window.addEventListener('message', onMessage);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const options = { start: start.value, end: end.value };
    if (!validSchoolOptions(options)) { showStatus('error', '開始日・終了日を正しく指定してください。'); return; }
    html = '';
    printButton.disabled = true;
    preview.style.display = 'none';
    submit.disabled = true;
    submit.textContent = '集計中…';
    form.setAttribute('aria-busy', 'true');
    for (const input of [month, start, end]) input.disabled = true;
    active = { id: crypto.randomUUID(), options };
    showStatus('loading', '予約とチケット残高を取得しています。期間が長い場合は数分かかります。');
    const request: SchoolRequest = {
      source: KARTE_MESSAGE_SOURCE,
      type: 'school-request',
      requestId: active.id,
      options: { ...options, mode: 'past' },
    };
    window.postMessage(request, location.origin);
    timer = window.setTimeout(() => {
      active = null;
      unlock();
      showStatus('error', '集計がタイムアウトしました。期間を短くして再度お試しください。');
    }, 310_000);
  });
  printButton.addEventListener('click', () => { if (html) print(html); });
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    window.removeEventListener('message', onMessage);
    dialog.remove();
  }, { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
}
