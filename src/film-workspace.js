import { randomUUID } from 'node:crypto';
import { escapeHtml as h, formatDuration } from './film-embed.js';
import { hidden, watermarkSetting } from './offer-fields.js';

const sections = new Map([
  ['details', 'Details'], ['price', 'Price'], ['screeners', 'Screening Links'], ['analytics', 'Analytics']
]);

export function filmTabUrl(id, tab, filters) {
  const query = new URLSearchParams({ film: id, tab });
  for (const name of ['kind', 'days', 'revision', 'member']) {
    const value = filters?.get(name);
    if (value) query.set(name, value);
  }
  return '/setup/dashboard?' + query + '#' + encodeURIComponent(id);
}

export function detailsUrl(id, {anchor = id, ...feedback} = {}) {
  const params = new URLSearchParams({film: id, tab: 'details', ...feedback});
  return '/setup/dashboard?' + params + '#' + encodeURIComponent(anchor);
}

export function filmNavigation(film, active) {
  const kind = film.id.startsWith('p-') ? 'Program' : 'Film';
  const tabs = [...sections].filter(([id]) => !film.archived || id !== 'price');
  return `<nav class="film-navigation" data-label="${kind} section" aria-label="${kind} sections for ${h(film.title || 'Untitled program')}">
    <div class="tab-bar subtabs">${tabs.map(([id, label]) =>
      `<a href="${h(filmTabUrl(film.id, id))}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</div></nav>`;
}

export function titleActions(item, csrf, preview) {
  const program = item.id.startsWith('p-');
  const kind = program ? 'program' : 'film';
  const url = program ? '/setup/program/' + h(item.id) : '/setup/dashboard/publication';
  const button = (action, label, primary = false) =>
    `<button class="${primary ? 'primary' : 'secondary'}" name="${program ? 'action' : 'visibility'}" value="${action}">${label} ${kind}</button>`;
  const edit = program && !item.archived;
  const editor = `form="info-${h(item.id)}" name="action"`;
  const note = item.archived ? 'Restoring keeps this ' + kind + ' private.'
    : program ? (item.published ? 'Unpublishing or archiving stops new sales.' : 'Publish the lineup to start selling.')
    : (item.published ? 'Unpublishing or archiving' : 'Archiving') + ' also takes programs that include this film offline.';
  return `<section class="title-actions">
    <form class="film-actions" method="post" action="${url}">
      ${hidden('csrf', csrf)}${program ? hidden('version', item.version) : hidden('filmId', item.id)}
      ${preview ? `<a class="primary-link secondary" data-private-preview href="/setup/preview/${h(item.id)}">Watch private preview</a>` : ''}
      ${edit ? `<button class="secondary" ${editor} value="preview">Save and preview</button>` : ''}
      ${item.published ? `<a class="primary-link secondary" href="#embed-${h(item.id)}">Embed ${kind}</a>` : ''}
      ${edit ? `<button ${editor} value="publish">${item.published ? 'Publish changes' : 'Publish program'}</button>` : ''}
      ${item.archived ? button('restore', 'Restore', true) :
        (item.published ? button(program ? 'unpublish' : 'private', 'Unpublish') : program ? '' : button('public', 'Publish', true)) +
        button('archive', 'Archive')}
    </form>
    <p class="hint">${note} Existing rentals, purchases and screening links stay valid.</p>
  </section>`;
}

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export function screeningIssue(store, owner, program) {
  if (!program.title || !program.rights || program.members.filter(m => m.role === 'film').length < 2)
    return 'Give the program a title, choose at least two films and confirm your rights. Save the draft, then create a link.';
  if (store.archivedMember(owner, program.members))
    return 'Restore or remove archived films before creating a link.';
}

function progressBar(percent, label) {
  return `<progress max="100" value="${percent}" aria-label="${h(label)}"></progress>`;
}

function progressRow(title, percent, label) {
  return `<li><span>${h(title)}</span>${progressBar(percent, label)}<span>${percent}%</span></li>`;
}

function watchedFilm({ title, covered, duration }, program) {
  const percent = duration ? Math.floor(100 * covered / duration) : 0;
  const label = (title || 'Film') + ' watched';
  if (program) return progressRow(title, percent, label);
  return `<div><strong>${percent}% watched</strong><span>${formatDuration(covered) || '0 sec'} of ${formatDuration(duration)}</span></div>${progressBar(percent, label)}`;
}

export function screeningProgress({ guest, progress, granted }) {
  if (!guest) return '';
  let content = granted ? 'Access granted · Playback unconfirmed' : 'No viewing activity';
  if (progress) {
    const { starts, last, films, program } = progress;
    const watched = films.filter(film => film.duration && film.covered >= .9 * film.duration).length;
    const details = films.map(film => watchedFilm(film, program)).join('');
    const time = new Date(last).toISOString();
    content = `${program ? `<strong>${watched} of ${films.length} films watched</strong><ul>${details}</ul>` : details}
      <span>${starts} screening${starts === 1 ? '' : 's'} · Last watched <time datetime="${time}">${time.slice(0, 10)} UTC</time></span>`;
  }
  return `<div class="guest-progress" data-guest-progress="${h(guest)}">${content}</div>`;
}

export function groupProgress({ group, aggregate: {visits, admissions, starts, seconds, films} }) {
  const rows = starts ? films.map(({ title, complete }) => {
    const percent = Math.round(100 * complete / starts);
    const label = title || 'Watched at least 90%';
    return progressRow(label, percent, `${label} · ${complete} of ${starts} starts`);
  }).join('') : '';
  return `<div class="section-stack" data-group-progress="${h(group)}"><dl class="metric-strip" aria-label="Group activity">
    <div><dt>Link visits</dt><dd>${visits}</dd></div>
    <div><dt>Granted</dt><dd>${admissions}</dd></div>
    <div><dt>Starts</dt><dd>${starts}</dd></div>
    <div><dt>Avg. watch time</dt><dd>${starts ? formatDuration(seconds / starts) || '0 sec' : '—'}</dd></div>
  </dl>
  ${rows ? `<div class="guest-progress">${films.length > 1 ? '<strong>Watched at least 90% of each film</strong>' : ''}
    <ul>${rows}</ul></div>` : ''}</div>`;
}

export function screeningManager(store, owner, film, csrf, viewer) {
  const path = '/setup/screeners/' + encodeURIComponent(film.id);
  const form = (inner, cls = '') => `<form class="${cls}" method="post" action="${path}">${hidden('csrf', csrf)}${inner}</form>`;
  const program = film.id.startsWith('p-');
  const links = store.screeningLinks(owner, film.id);
  const mark = code => code ? `<small>Watermark <code>${h(code)}</code></small>` : '';
  const cards = links.map(link => {
    const expired = link.deadline <= Date.now();
    const state = link.state === 'revoked' ? 'Revoked' : expired ? 'Expired' : link.state === 'active' ? 'Active' : 'Paused';
    const access = link.restricted ? `${link.guests.length} invited ${link.guests.length === 1 ? 'viewer' : 'viewers'}` : 'Anyone with the link';
    const controls = hidden('link', link.id);
    const limit = link.allowance === null ? 'Unlimited' : link.allowance + (link.individual ? ' per recipient' : ' across this link');
    return `<article class="screen-link" aria-label="${h(link.label)}">
      <header class="section-head"><h4>${h(link.label)}</h4><span class="provider-status">${state}</span></header>
      <dl class="fact-grid">
        <div><dt>Access</dt><dd>${access}${link.hasPassword ? ' · Password required' : ''}${mark(link.watermarkCode)}</dd></div>
        <div><dt>Screening limit</dt><dd>${limit}</dd></div>
        <div><dt>Expires (UTC)</dt><dd>${date.format(link.deadline)}</dd></div>
        <div><dt>${program ? 'Program version' : 'Film revision'}</dt><dd>${program ? 'Saved lineup · ' + h(link.revision.slice(0, 12)) : link.revision === film.revision ? 'Current cut' : h(link.revision.slice(0, 12))}</dd></div>
      </dl>
      ${!link.restricted && link.aggregate ? groupProgress(link) : ''}
      ${link.state !== 'revoked' && !expired ? `
        ${link.restricted && link.guests.every(guest => guest.invited)
          ? '<p class="hint">' + (link.guests.length ? 'Each guest was emailed a personal link' + (link.hasPassword ? ' and the password' : '') + '.' : 'No guests have access.') + '</p>'
          : `<div class="link-copy">
        <label>Private screening URL<input readonly value="${h(viewer + '/s/' + link.token + '/')}"></label>
        <button type="button" data-copy-screening aria-label="Copy link for ${h(link.label)}" hidden>Copy link</button><span role="status"></span></div>`}
        ${link.hasPassword && !link.canRevealPassword ? '<p class="hint">This older link’s password can’t be shown. If you’ve lost it, create a new link and revoke this one.</p>' : ''}
        ${form(controls + `${link.canRevealPassword ? `<button type="button" class="secondary" data-show-password hidden aria-expanded="false" aria-controls="password-${h(link.id)}"><span>Show password</span><span class="info-caption"> for ${h(link.label)}</span></button>` : ''}
          <button class="secondary" name="action" value="${link.state === 'active' ? 'pause' : 'resume'}">${link.state === 'active' ? 'Pause' : 'Resume'}<span class="info-caption"> ${h(link.label)}</span></button>
          <button class="secondary" name="action" value="revoke">Revoke link<span class="info-caption"> for ${h(link.label)}</span></button>`, 'inline-actions')}
        ${link.canRevealPassword ? `<div class="link-copy" id="password-${h(link.id)}" hidden>
          <label>Screening password<input readonly autocomplete="off" spellcheck="false"></label>
          <button type="button" data-copy-password aria-label="Copy password for ${h(link.label)}">Copy password</button>
          <span role="status"></span></div><span class="hint" data-password-error role="status"></span>` : ''}
        ${link.guests.map(guest => form(controls + hidden('email', guest.email) + `<span>${h(guest.email)}${mark(guest.watermarkCode)}</span>
          <button class="secondary" name="action" value="remove">Remove access<span class="info-caption"> for ${h(guest.email)} to ${h(link.label)}</span></button>
          ${screeningProgress(guest)}`, 'inline-actions guest-access')).join('')}` : ''}
    </article>`;
  }).join('');
  const existing = cards ? `<section class="section-stack"><h3>Shared links</h3>${cards}</section>` : '';
  if (film.archived) return existing || '<p class="hint">No screening links. Restore this title to create one.</p>';
  const issue = program && screeningIssue(store, owner, film);
  const create = `<section class="screen-create"><header class="section-heading"><h3>Create screening link</h3>
    <p class="hint">Viewers can watch the full ${program ? 'saved lineup' : 'film'} for free.</p>
    ${issue ? `<p class="hint">${issue} <a href="${h(detailsUrl(film.id))}">Edit details</a></p>` : ''}</header>
    ${form(`${hidden('requestId', randomUUID())}${program ? hidden('version', film.version) : ''}<div class="field-pair"><label>Link name<input name="label" required maxlength="100" placeholder="Festival jury"></label>
      <label>Password (optional)<input type="password" autocomplete="new-password" name="password" maxlength="200"></label></div>
      <label>Invited emails<textarea name="emails" rows="1" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Type or paste email addresses"></textarea><small>We’ll email each guest a personal link and any password you set. You’ll see their viewing progress. Leave this blank to share a link yourself.</small></label>
      <div class="filter-row"><label>Expires in days<input name="days" type="number" value="30" min="1" max="365" required></label>
      <label>Screening limit<input name="limit" type="number" min="1" max="100000" placeholder="Unlimited"></label>
      <label>Apply limit<select name="scope"><option value="group">Across the link</option><option value="person">Per invited recipient</option></select></label></div>
      ${watermarkSetting('Screening watermark', 'watermark')}
      <button name="action" value="create"${issue ? ' disabled' : ''}>Create screening link</button>`)}
    </section>`;
  return `<div class="screen-workspace">${create}${existing}</div>`;
}
