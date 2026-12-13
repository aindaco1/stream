import { escapeHtml as h } from './film-embed.js';
import { hidden } from './offer-fields.js';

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

export function screeningManager(store, owner, film, csrf, viewer) {
  const path = '/setup/screeners/' + encodeURIComponent(film.id);
  const form = (inner, cls = '') => `<form class="${cls}" method="post" action="${path}">${hidden('csrf', csrf)}${inner}</form>`;
  const program = film.id.startsWith('p-');
  const links = store.screeningLinks(owner, film.id);
  const cards = links.map(link => {
    const expired = link.deadline <= Date.now();
    const state = link.state === 'revoked' ? 'Revoked' : expired ? 'Expired' : link.state === 'active' ? 'Active' : 'Paused';
    const access = link.restricted ? `${link.guests.length} invited ${link.guests.length === 1 ? 'viewer' : 'viewers'}` : 'Anyone with the link';
    const controls = hidden('link', link.id);
    const limit = link.allowance === null ? 'Unlimited' : link.allowance + (link.individual ? ' per recipient' : ' across this link');
    return `<article class="screen-link" aria-label="${h(link.label)}">
      <header class="section-head"><h4>${h(link.label)}</h4><span class="provider-status">${state}</span></header>
      <dl class="fact-grid">
        <div><dt>Access</dt><dd>${access}${link.hasPassword ? ' · Password required' : ''}</dd></div>
        <div><dt>Screening limit</dt><dd>${limit}</dd></div>
        <div><dt>Expires (UTC)</dt><dd>${date.format(link.deadline)}</dd></div>
        <div><dt>${program ? 'Program version' : 'Film revision'}</dt><dd>${program ? 'Saved lineup · ' + h(link.revision.slice(0, 12)) : link.revision === film.revision ? 'Current cut' : h(link.revision.slice(0, 12))}</dd></div>
      </dl>
      ${link.state !== 'revoked' && !expired ? `<div class="link-copy">
        <label>Private screening URL<input readonly value="${h(viewer + '/s/' + link.token + '/')}"></label>
        <button type="button" data-copy-screening aria-label="Copy link for ${h(link.label)}" hidden>Copy link</button><span role="status"></span></div>
        ${form(controls + `<button class="secondary" name="action" value="${link.state === 'active' ? 'pause' : 'resume'}">${link.state === 'active' ? 'Pause' : 'Resume'}<span class="info-caption"> ${h(link.label)}</span></button>
          <button class="secondary" name="action" value="revoke">Revoke link<span class="info-caption"> for ${h(link.label)}</span></button>`, 'inline-actions')}
        ${link.guests.map(email => form(controls + hidden('email', email) + `<span>${h(email)}</span><button class="secondary" name="action" value="remove">Remove access<span class="info-caption"> for ${h(email)} to ${h(link.label)}</span></button>`, 'inline-actions guest-access')).join('')}` : ''}
    </article>`;
  }).join('');
  const existing = cards ? `<section class="section-stack"><h3>Shared links</h3>${cards}</section>` : '';
  if (film.archived) return existing || '<p class="hint">No screening links. Restore this title to create one.</p>';
  const issue = program && screeningIssue(store, owner, film);
  const create = `<section class="screen-create"><header class="section-heading"><h3>Create screening link</h3>
    <p class="hint">Viewers can watch the full ${program ? 'saved lineup' : 'film'} for free. Send the link yourself and share any password separately.</p>
    ${issue ? `<p class="hint">${issue} <a href="${h(detailsUrl(film.id))}">Edit details</a></p>` : ''}</header>
    ${form(`${program ? hidden('version', film.version) : ''}<div class="field-pair"><label>Link name<input name="label" required maxlength="100" placeholder="Festival jury"></label>
      <label>Password (optional)<input type="password" autocomplete="new-password" name="password" maxlength="200"></label></div>
      <label>Invited emails<textarea name="emails" rows="2" placeholder="viewer@example.com"></textarea><small>Leave blank for anyone with the link.</small></label>
      <div class="filter-row"><label>Expires in days<input name="days" type="number" value="7" min="1" max="365" required></label>
      <label>Screening limit<input name="limit" type="number" min="1" max="100000" placeholder="Unlimited"></label>
      <label>Apply limit<select name="scope"><option value="group">Across the link</option><option value="person">Per invited recipient</option></select></label></div>
      <button name="action" value="create"${issue ? ' disabled' : ''}>Create screening link</button>`)}
    </section>`;
  return `<div class="screen-workspace">${create}${existing}</div>`;
}
