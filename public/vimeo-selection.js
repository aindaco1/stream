const path = '/setup/vimeo';
const library = document.querySelector('[data-library]');
const csrf = document.querySelector('input[name=csrf]')?.value;
const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';

async function request(url, body) {
  const response = await fetch(url, { method: body ? 'POST' : 'GET', body, credentials: 'same-origin',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Vimeo workspace request failed');
  return response.json();
}

// An explicit browser reload syncs Vimeo. Scrolling, selecting and progress updates only read Stream's index.
if (reloaded && (library || document.querySelector('[data-index-error]'))) {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = path;
  for (const [name, value] of Object.entries({ csrf, action: 'refresh' })) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
} else if (document.querySelector('[data-index-loading]')) {
  const check = async () => {
    try {
      if (!document.hidden && (await request(path + '?part=index')).status !== 'loading') {
        location.replace(path + '?synced=1');
        return;
      }
    } catch { /* Retry when the workspace is reachable. */ }
    setTimeout(check, 1500);
  };
  setTimeout(check, 1000);
} else if (library) {
  mountLibrary(library);
}

function mountLibrary(root) {
  const form = document.querySelector('#vimeo-picker');
  const rows = root.querySelector('[data-library-rows]');
  const bulk = root.querySelector('[data-bulk]');
  const review = form.querySelector('[value=review]');
  const output = form.querySelector('output');
  const error = root.querySelector('[data-library-error]');
  const batch = root.dataset.batch;
  let version = Number(root.dataset.version);
  let eligible = Number(root.dataset.eligible), eligibleBytes = Number(root.dataset.eligibleBytes);
  let count = Number(root.dataset.count), bytes = Number(root.dataset.bytes);
  let writes = Promise.resolve(), sequence = 0, failed = false;
  const endpoint = part => path + '?' + new URLSearchParams({ part, batch });

  function render() {
    const all = count > 0 && count === eligible;
    bulk.textContent = all ? 'Clear Selection' : 'Select All';
    bulk.value = all ? 'clear' : 'all';
    bulk.hidden = !eligible;
    const [unit, divisor] = bytes >= 1e9 ? ['gigabyte', 1e9] : bytes >= 1e6 ? ['megabyte', 1e6] : ['kilobyte', 1e3];
    const size = new Intl.NumberFormat('en-US', { style: 'unit', unit, maximumFractionDigits: 2 }).format(bytes / divisor);
    output.value = count + (count === 1 ? ' video' : ' videos') + ' selected · ' + size;
    review.disabled = failed || !count;
    form.hidden = !count;
    review.parentElement.hidden = !count;
  }
  function fail() {
    failed = true;
    error.hidden = false;
    bulk.disabled = true;
    for (const checkbox of rows.querySelectorAll('[name=selected]')) checkbox.disabled = true;
    render();
  }
  function save(action, item) {
    sequence++;
    writes = writes.then(async () => {
      if (failed) return;
      const body = new URLSearchParams({ csrf, batch, action, version });
      if (item) {
        body.set('visible', item.id);
        if (item.checked) body.set('selected', item.id);
      }
      version = (await request(endpoint('selection'), body)).version;
    }).catch(fail);
    render();
  }

  bulk.addEventListener('click', event => {
    event.preventDefault();
    const select = bulk.value === 'all';
    for (const checkbox of rows.querySelectorAll('[name=selected]:enabled')) checkbox.checked = select;
    count = select ? eligible : 0;
    bytes = select ? eligibleBytes : 0;
    save(select ? 'all' : 'clear');
  });
  rows.addEventListener('change', event => {
    const checkbox = event.target;
    if (checkbox.name !== 'selected' || failed) return;
    const change = checkbox.checked ? 1 : -1;
    count += change;
    bytes += change * Number(checkbox.dataset.bytes);
    save('page', { id: checkbox.value, checked: checkbox.checked });
  });
  form.addEventListener('submit', async event => {
    const action = event.submitter?.value;
    if (action !== 'review' && action !== 'previous') return;
    event.preventDefault();
    let pending;
    do { pending = writes; await pending; } while (pending !== writes);
    if (!failed && action === 'previous') location.assign(path + '?page=' + (Number(root.dataset.page) - 1));
    else if (!failed && count) location.assign(path + '?step=review');
  });
  window.addEventListener('pageshow', event => { if (event.persisted) location.replace(path); });
  render();

  let page = Number(root.dataset.page);
  const more = root.querySelector('[data-more]');
  if (more) {
    let loading = false;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) appendPage();
    }, { rootMargin: '250px' });
    async function appendPage() {
      if (loading || failed || !more.isConnected) return;
      loading = true;
      try {
        // Apply any selection changes made during the read before appending new checkboxes.
        let result, start;
        do {
          await writes;
          if (failed) return;
          start = sequence;
          result = await request(endpoint('rows') + '&page=' + (page + 1));
        } while (start !== sequence);
        if (result.version !== version) return fail();
        const fragment = document.createRange().createContextualFragment(result.html);
        const first = fragment.firstElementChild;
        if (first?.matches('.library-folder') && first.dataset.folder === rows.lastElementChild?.dataset.folder) first.remove();
        rows.append(fragment);
        page++;
        if (!result.next) { observer.disconnect(); more.remove(); }
      } catch { observer.disconnect(); more.textContent = 'Retry loading videos'; }
      finally { loading = false; }
    }
    more.addEventListener('click', event => { event.preventDefault(); appendPage(); });
    observer.observe(more);
  }

  const activity = root.querySelector('[data-activity]');
  if (!activity.hasAttribute('data-pending') && !root.querySelector('[data-status=queued], [data-status=working], [data-status=cancelling]')) return;
  async function refreshProgress() {
    if (document.hidden) { setTimeout(refreshProgress, 2500); return; }
    try {
      const slots = [...root.querySelectorAll('[data-job]')].filter(slot => ['queued','working','cancelling'].includes(slot.dataset.status));
      let remaining = 0, cancelled = false;
      // Bound each status read even when the whole library has been queued.
      for (let offset = 0; offset < Math.max(1, slots.length); offset += 50) {
        const group = slots.slice(offset, offset + 50);
        const ids = new URLSearchParams(group.map(slot => ['job', slot.dataset.job]));
        const result = await request(endpoint('progress') + '&' + ids);
        remaining = result.remaining;
        if (!offset && activity.innerHTML !== result.activity) activity.innerHTML = result.activity;
        const states = new Map(result.jobs.map(job => [job.id, job]));
        for (const slot of group) {
          const job = states.get(slot.dataset.job);
          if (!job || slot.dataset.status === job.status) continue;
          slot.dataset.status = job.status;
          slot.innerHTML = job.html;
          if (job.status === 'cancelled') {
            cancelled = true;
            const input = slot.closest('.library-item')?.querySelector('[name=selected]');
            if (input && !failed) input.disabled = false;
            (slot.closest('[data-earlier]') || slot).remove();
          }
        }
      }
      if (cancelled || !remaining) {
        await writes;
        const start = sequence;
        const result = await request(endpoint('summary'));
        if (start === sequence && version === result.version) {
          eligible = result.summary.eligibleCount;
          eligibleBytes = result.summary.eligibleBytes;
          count = result.summary.count;
          bytes = result.summary.bytes;
          render();
        }
      }
      if (!remaining && !root.querySelector('[data-status=queued], [data-status=working], [data-status=cancelling]')) return;
    } catch { /* The next local status read can recover from a network interruption. */ }
    setTimeout(refreshProgress, 2000);
  }
  setTimeout(refreshProgress, 750);
}
