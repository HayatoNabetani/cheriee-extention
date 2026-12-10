const DIALOG_ID = 'cheriee-karte-date-dialog';
const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const arrowOffsets = new Map([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
  ['ArrowUp', -7],
  ['ArrowDown', 7],
]);

const dateLabel = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'UTC',
  dateStyle: 'full',
});

/** チェックイン日を月間カレンダーから選ぶ。today は JST の YYYY-MM-DD。 */
export function openHotelPrintDateDialog(today: string, onSelect: (date: string) => void): void {
  if (document.getElementById(DIALOG_ID)) return;

  const dialog = document.createElement('dialog');
  dialog.id = DIALOG_ID;
  dialog.setAttribute('aria-labelledby', 'hotel-date-title');
  dialog.innerHTML = `<style>
    #${DIALOG_ID} {
      margin: auto; width: min(380px, calc(100vw - 24px)); max-width: none;
      max-height: 90vh; padding: 0; border: 0; border-radius: 10px;
      background: #fff; color: #111; box-shadow: 0 8px 30px rgba(0,0,0,.35);
      color-scheme: light; font: 14px/1.5 "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, sans-serif;
    }
    #${DIALOG_ID}::backdrop { background: rgba(0,0,0,.4); }
    #${DIALOG_ID} * { box-sizing: border-box; }
    #${DIALOG_ID} form { margin: 0; padding: 20px; }
    #${DIALOG_ID} h2 { margin: 0; font-size: 16px; font-weight: 700; }
    #${DIALOG_ID} p { margin: 6px 0 0; color: #555; font-size: 12px; }
    #${DIALOG_ID} button {
      border: 1px solid transparent; border-radius: 6px; background: #fff;
      color: #111; font: inherit; cursor: pointer;
    }
    #${DIALOG_ID} button:hover { background: #eef4fd; }
    #${DIALOG_ID} button:focus-visible { outline: 2px solid #2366c0; outline-offset: 1px; }
    #${DIALOG_ID} .hotel-calendar-month {
      display: flex; align-items: center; justify-content: space-between; margin-top: 12px;
    }
    #${DIALOG_ID} .hotel-calendar-month button { width: 36px; height: 34px; font-size: 20px; }
    #${DIALOG_ID} .hotel-calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
    #${DIALOG_ID} .hotel-calendar-weekdays { margin: 4px 0; color: #555; font-size: 12px; text-align: center; }
    #${DIALOG_ID} [data-date] { min-height: 34px; padding: 0; }
    #${DIALOG_ID} [aria-current="date"] { border-color: #2867c6; }
    #${DIALOG_ID} [aria-pressed="true"], #${DIALOG_ID} button[type="submit"] { background: #2867c6; color: #fff; }
    #${DIALOG_ID} [aria-pressed="true"]:hover, #${DIALOG_ID} button[type="submit"]:hover { background: #2155a4; }
    #${DIALOG_ID} .hotel-calendar-actions {
      display: flex; justify-content: flex-end; flex-wrap: wrap; margin-top: 14px; gap: 8px;
    }
    #${DIALOG_ID} .hotel-calendar-actions button { padding: 8px 14px; border-color: #ccc; }
    #${DIALOG_ID} .hotel-calendar-actions button[type="submit"] { border-color: transparent; font-weight: 600; }
  </style>
  <form>
    <h2 id="hotel-date-title">チェックイン日を選択</h2>
    <p>選択した日にチェックインするホテル予約を表示します。</p>
    <div class="hotel-calendar-month">
      <button type="button" data-previous-month aria-label="前の月">‹</button>
      <strong id="hotel-calendar-month-label" aria-live="polite"></strong>
      <button type="button" data-next-month aria-label="次の月">›</button>
    </div>
    <div class="hotel-calendar-grid hotel-calendar-weekdays" aria-hidden="true">
      ${weekdays.map((day) => `<span>${day}</span>`).join('')}
    </div>
    <div class="hotel-calendar-grid" data-days role="group" aria-labelledby="hotel-calendar-month-label"></div>
    <p data-selected-date role="status"></p>
    <div class="hotel-calendar-actions">
      <button type="button" data-cancel>キャンセル</button>
      <button type="submit">予約を表示</button>
    </div>
  </form>`;

  const days = dialog.querySelector<HTMLElement>('[data-days]')!;
  const monthLabel = dialog.querySelector('#hotel-calendar-month-label')!;
  const selectedLabel = dialog.querySelector('[data-selected-date]')!;
  const month = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  let selectedDate = today;

  function updateSelectedLabel(): void {
    selectedLabel.textContent = `選択中 ${dateLabel.format(new Date(`${selectedDate}T00:00:00Z`))}`;
  }

  function renderMonth(focusedDate = selectedDate): void {
    const year = month.getUTCFullYear();
    const monthIndex = month.getUTCMonth();
    const monthKey = month.toISOString().slice(0, 7);
    const focusKey = focusedDate.startsWith(monthKey) ? focusedDate : `${monthKey}-01`;
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const buttons = document.createDocumentFragment();
    monthLabel.textContent = `${year}年${monthIndex + 1}月`;

    for (let day = 1; day <= lastDay; day++) {
      const date = new Date(Date.UTC(year, monthIndex, day));
      const key = date.toISOString().slice(0, 10);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(day);
      button.dataset.date = key;
      button.tabIndex = key === focusKey ? 0 : -1;
      button.setAttribute('aria-label', dateLabel.format(date));
      button.setAttribute('aria-pressed', String(key === selectedDate));
      if (key === today) button.setAttribute('aria-current', 'date');
      if (day === 1) button.style.gridColumnStart = String(date.getUTCDay() + 1);
      buttons.appendChild(button);
    }
    days.replaceChildren(buttons);
  }

  function focusDay(button: HTMLButtonElement): void {
    const previous = days.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    button.tabIndex = 0;
    button.focus();
  }

  days.addEventListener('click', (event) => {
    const button = event.target as HTMLButtonElement;
    if (!button.dataset.date) return;
    days.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    selectedDate = button.dataset.date;
    button.setAttribute('aria-pressed', 'true');
    focusDay(button);
    updateSelectedLabel();
  });

  days.addEventListener('keydown', (event) => {
    const key = (event.target as HTMLButtonElement).dataset.date;
    const offset = arrowOffsets.get(event.key);
    if (!key || offset === undefined) return;
    event.preventDefault();
    const next = new Date(`${key}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + offset);
    const nextKey = next.toISOString().slice(0, 10);
    if (next.getUTCMonth() !== month.getUTCMonth()) {
      month.setUTCFullYear(next.getUTCFullYear(), next.getUTCMonth(), 1);
      renderMonth(nextKey);
    }
    const button = days.querySelector<HTMLButtonElement>(`[data-date="${nextKey}"]`);
    if (button) focusDay(button);
  });

  function moveMonth(offset: number): void {
    month.setUTCMonth(month.getUTCMonth() + offset);
    renderMonth();
  }
  dialog.querySelector('[data-previous-month]')!.addEventListener('click', () => moveMonth(-1));
  dialog.querySelector('[data-next-month]')!.addEventListener('click', () => moveMonth(1));
  dialog.querySelector('[data-cancel]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });

  dialog.querySelector('form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    dialog.close();
    onSelect(selectedDate);
  });

  renderMonth();
  updateSelectedLabel();
  document.body.appendChild(dialog);
  dialog.showModal();
  days.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
}
