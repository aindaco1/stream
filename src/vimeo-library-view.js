import { escapeHtml as h } from './film-embed.js';
import { hidden, formatDuration } from './offer-fields.js';

export const path = '/setup/vimeo';
export const videos = count => count + (count === 1 ? ' video' : ' videos');
export function size(bytes) {
  const [unit, divisor] = bytes >= 1e9 ? ['gigabyte', 1e9] : bytes >= 1e6 ? ['megabyte', 1e6] : ['kilobyte', 1e3];
  return new Intl.NumberFormat('en-US', { style: 'unit', unit, maximumFractionDigits: 2 }).format(bytes / divisor);
}

export function jobControls(job, form) {
  if (!job || job.status === 'cancelled') return '';
  if (job.status === 'ready') return `<a href="/setup/dashboard?film=${h(job.id)}#${h(job.id)}">Open imported film</a>`;
  const status = { queued: 'Queued', working: 'Importing', cancelling: 'Cancelling', error: 'Import failed' }[job.status];
  const action = (verb, label) => form(verb, hidden('job', job.id) + '<button class="text-action">' + label + '</button>');
  return `<span>${h(status)}</span>${job.status === 'error' ? action('retry', 'Retry') : ''}
    ${job.status !== 'cancelling' ? action('cancel', 'Cancel import') : ''}${job.error ? `<small>${h(job.error)}</small>` : ''}`;
}

export function activityView({ remaining, current }) {
  if (!current) return '';
  const title = current.status === 'cancelling' ? 'Cancelling' : current.done >= current.size ? 'Checking film' : 'Importing';
  return `<div class="import-activity"><span class="import-spinner" aria-hidden="true"></span><div>
    <strong>${title} · ${h(current.title)}</strong><div class="hint">${size(current.done)} of ${size(current.size)}${remaining > 1 ? ' · ' + (remaining - 1) + ' waiting' : ''}</div></div>
    <progress aria-label="Import progress" value="${current.done}" max="${Math.max(1,current.size)}"></progress></div>`;
}

export function libraryRows(rows, form) {
  let lastFolder;
  return rows.map(item => {
    const group = item.folderId !== lastFolder;
    lastFolder = item.folderId;
    const copy = item.original ? 'Original' : 'Viewing copy' + (item.height ? ' · ' + item.height + 'p' : '');
    const job = item.job;
    const note = item.reason || copy + (item.changed ? ' · Updated cut' : '');
    return `${group && item.folder ? `<h3 class="library-folder" data-folder="${h(item.folderId)}">${h(item.folder)}</h3>` : ''}
      <div class="library-item" data-folder="${h(item.folderId || '')}" data-source="${h(item.id)}">
        <label class="video-row"><input form="vimeo-picker" type="checkbox" name="selected" value="${h(item.id)}" data-bytes="${item.size}"
          ${item.eligible && item.selected ? 'checked' : ''} ${item.eligible ? '' : 'disabled'} aria-label="${h(item.title)}">
          <span class="video-title">${h(item.title)}<small>${h(note)}</small></span>
          <span class="video-meta">${formatDuration(item.duration)}</span><span class="video-meta">${size(item.size)}</span></label>
        ${item.eligible ? `<input form="vimeo-picker" type="hidden" name="visible" value="${h(item.id)}">` : ''}
        ${job && job.status !== 'cancelled' ? `<div class="job-state" data-job="${h(job.id)}" data-status="${h(job.status)}">${jobControls(job, form)}</div>` : ''}
      </div>`;
  }).join('');
}

export function libraryView({ rows, total, summary, selectionVersion }, { activity, earlier, pageNo, batch, csrf, form, earlierPage }) {
  const all = summary.eligibleCount > 0 && summary.count === summary.eligibleCount;
  return `<section class="import-card" data-library data-batch="${h(batch)}" data-version="${selectionVersion}" data-page="${pageNo}"
    data-count="${summary.count}" data-bytes="${summary.bytes}" data-eligible="${summary.eligibleCount}" data-eligible-bytes="${summary.eligibleBytes}">
    <div data-activity aria-live="polite"${activity.remaining ? ' data-pending' : ''}>${activityView(activity)}</div>
    <header class="section-head"><h2>${videos(total)}</h2>
    <button ${summary.eligibleCount ? '' : 'hidden'} form="vimeo-picker" class="text-action" name="navigate" value="${all ? 'clear' : 'all'}" data-bulk>${all ? 'Clear Selection' : 'Select All'}</button></header>
    <form id="vimeo-picker" method="post" action="${path}">${hidden('csrf',csrf)}${hidden('action','page')}${hidden('page',pageNo)}${hidden('batch',batch)}
      <div class="selection-summary"${summary.eligibleCount ? '' : ' hidden'}><output>${videos(summary.count)} selected · ${size(summary.bytes)}</output><button name="navigate" value="review">Review selection</button></div>
    </form>
    <p data-library-error role="alert" hidden>We couldn\'t save your selection. Reopen the library and check which films are selected. <a href="${path}">Reopen library</a></p>
    <div data-library-rows>${rows.length ? libraryRows(rows, form) : '<p class="hint">This Vimeo library is empty.</p>'}</div>
    <div class="inline-actions">${pageNo > 1 ? '<button form="vimeo-picker" name="navigate" value="previous" class="text-action">Previous videos</button>' : ''}
      ${pageNo * 50 < total ? '<button form="vimeo-picker" name="navigate" value="next" class="text-action" data-more>More videos</button>' : ''}</div>
    ${earlier.length || earlierPage > 1 ? `<section class="section-stack"><h3>Earlier imports</h3>${earlier.slice(0,50).map(job =>
      `<div data-earlier><strong>${h(job.title)}</strong><div class="job-state" data-job="${h(job.id)}" data-status="${h(job.status)}">${jobControls(job, form)}</div></div>`).join('')}
      ${earlierPage > 1 ? `<a href="?earlier=${earlierPage - 1}">Previous imports</a>` : ''}
      ${earlier.length > 50 ? `<a href="?earlier=${earlierPage + 1}">More imports</a>` : ''}</section>` : ''}
    </section>`;
}
