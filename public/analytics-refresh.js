import './chart.js';

const choices = document.querySelector('[data-report-rows]');
if (choices) {
  await import('./table-rows.js');
  const header = DustWaveAdminShellTableRows.createHeader(document, {
    key: 'directory', value: choices.dataset.reportRows, rowsLabel: 'Rows', allLabel: 'All',
    onChange(size) {
      const url = new URL(location.href);
      url.searchParams.delete('page');
      url.searchParams.set('rows', size);
      url.hash = 'directory';
      location.assign(url);
    }
  });
  if (choices.dataset.all !== 'true') header.querySelector('[data-table-rows]').lastElementChild.remove();
  header.querySelector('[data-table-count]').textContent = choices.dataset.total + ' total';
  choices.replaceWith(header);
}

// Only refresh the figures. A filmmaker may be editing a price or watching a preview.
const overview = document.querySelector('[data-report="overview"]');
const progress = document.querySelectorAll('[data-guest-progress], [data-group-progress]');
const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
function localize(row) {
  const time = row.querySelector('time');
  if (time) time.textContent = localDate.format(new Date(time.dateTime));
}
progress.forEach(localize);
if (progress.length || overview?.hasAttribute('data-pending-fees')) {
  const csrf = document.querySelector('input[name="csrf"]').value;
  let timer, busy = false, finished = false;
  function schedule(delay = 30000) {
    clearTimeout(timer);
    if (!document.hidden && !busy && !finished) timer = setTimeout(refresh, delay);
  }
  async function refresh() {
    if (document.hidden || busy || finished) return;
    busy = true;
    try {
      const response = await fetch(location.href, {headers:{'X-Stream-Analytics':csrf},
        credentials:'same-origin', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(10000)});
      if (response.status === 401) finished = true;
      if (!response.ok || response.headers.get('X-Stream-Analytics') !== '1') return;
      const update = new DOMParser().parseFromString(await response.text(), 'text/html');
      for (const row of progress) {
        const attr = row.hasAttribute('data-group-progress') ? 'data-group-progress' : 'data-guest-progress';
        const fresh = update.querySelector('[' + attr + '="' + CSS.escape(row.getAttribute(attr)) + '"]');
        if (!fresh) { row.replaceChildren(); continue; }
        localize(fresh);
        if (row.innerHTML !== fresh.innerHTML) row.replaceChildren(...fresh.childNodes);
      }
      if (progress.length) return;
      const alert = document.querySelector('[data-transfer-alert]');
      const freshAlert = update.querySelector('[data-transfer-alert]');
      if (alert && freshAlert && alert.innerHTML !== freshAlert.innerHTML) alert.replaceChildren(...freshAlert.childNodes);
      for (const fresh of update.querySelectorAll('[data-report]')) {
        const card = document.querySelector('[data-report="' + CSS.escape(fresh.dataset.report) + '"]');
        if (!card) continue;
        for (const entry of fresh.querySelectorAll('[data-stat]')) {
          const current = card.querySelector('[data-stat="' + CSS.escape(entry.dataset.stat) + '"]');
          if (!current) continue;
          const label = current.querySelector('dt');
          label.dataset.fieldHelp = entry.querySelector('dt').dataset.fieldHelp;
          const tip = document.getElementById(label.querySelector('button')?.getAttribute('aria-describedby'));
          if (tip) tip.textContent = label.dataset.fieldHelp;
          current.querySelector('dd').textContent = entry.querySelector('dd').textContent;
        }
        for (const part of fresh.querySelectorAll('[data-overview-part]')) {
          const current = card.querySelector('[data-overview-part="' + part.dataset.overviewPart + '"]');
          if (!current) continue;
          // A different highlighted day should not reset the chart or steal focus.
          const values = node => Array.from(node.querySelectorAll('[data-value]'), bar => bar.dataset.value).join('|');
          if (part.dataset.overviewPart === 'history' && values(current) === values(part) &&
              current.querySelector('.revenue-ranking')?.innerHTML === part.querySelector('.revenue-ranking')?.innerHTML) continue;
          const plots = [...current.querySelectorAll('.chart-plot')];
          const focused = plots.indexOf(document.activeElement);
          current.replaceChildren(...part.childNodes);
          if (focused >= 0) current.querySelectorAll('.chart-plot')[focused]?.focus({preventScroll:true});
        }
        const oldNote = card.querySelector('.net-calculation'), newNote = fresh.querySelector('.net-calculation');
        if (oldNote) oldNote.remove();
        if (newNote) card.querySelector('.analytics-breakdown').append(newNote);
        card.toggleAttribute('data-pending-fees', fresh.hasAttribute('data-pending-fees'));
      }
      // Fee confirmation can change the directory's rank and page membership.
      const directory = document.querySelector('[data-directory]');
      const rows = update.querySelector('[data-directory]');
      if (directory && rows && directory.innerHTML !== rows.innerHTML) {
        const focused = document.activeElement.closest('[data-report-row]')?.dataset.reportRow;
        directory.replaceChildren(...rows.childNodes);
        if (focused) directory.querySelector('[data-report-row="' + CSS.escape(focused) + '"] a')?.focus({preventScroll:true});
      }
      finished = !overview.hasAttribute('data-pending-fees');
    } catch { /* Retry when the dashboard is visible and connected again. */ }
    finally { busy = false; schedule(); }
  }
  document.addEventListener('visibilitychange', () => schedule(0));
  schedule();
}
