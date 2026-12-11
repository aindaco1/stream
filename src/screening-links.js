import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { escapeHtml as h } from './film-embed.js';
import { hidden } from './offer-fields.js';
import { mailbox } from './stream-email.js';
import { validRights } from './program-store.js';
const scrypt = promisify(derive);

export async function passwordMatches(value, encoded) {
  if (!encoded) return true;
  if (typeof value !== 'string' || value.length > 200) return false;
  const [salt, digest] = encoded.split('.');
  return timingSafeEqual(await scrypt(value, salt, 32), Buffer.from(digest, 'hex'));
}

export async function createScreeningLink(store, owner, film, form) {
  const label = form.label?.trim(),
    password = form.password || '';
  const emails = [
    ...new Set(
      (form.emails || '')
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(mailbox)
    )
  ];
  const days = Number(form.days),
    allowance = form.limit ? Number(form.limit) : null;
  if (
    !validRights(film.rights) ||
    !label ||
    label.length > 100 ||
    password.length > 200 ||
    emails.length > 100 ||
    emails.some((e) => !e) ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 365 ||
    (allowance !== null && (!Number.isInteger(allowance) || allowance < 1 || allowance > 100000)) ||
    (form.scope === 'person' && !emails.length)
  )
    throw Error('Check the label, recipients, expiry and screening allowance.');
  const salt = randomBytes(16).toString('hex');
  return store.createScreener(owner, film.id, film.revision, {
    label,
    emails,
    deadline: Date.now() + days * 86400000,
    allowance,
    individual: form.scope === 'person',
    password: password ? salt + '.' + (await scrypt(password, salt, 32)).toString('hex') : null
  });
}

export function screeningManager(store, owner, film, csrf, viewer) {
  const path = '/setup/screeners/' + film.id;
  const form = (inner) =>
    '<form method="post" action="' + path + '">' + hidden('csrf', csrf) + inner + '</form>';
  return `<a href="/setup/dashboard#${h(film.id)}">Back to film</a><h1>Screening links for ${h(film.title)}</h1>
    ${store
      .screeningLinks(owner, film.id)
      .map(
        (
          link
        ) => `<section><h2>${h(link.label)}</h2><p>${h(link.state)} · ${link.allowance === null ? 'Unlimited screenings' : link.allowance + ' screenings ' + (link.individual ? 'per invited recipient' : 'across this link')} · Cut ${h(link.revision.slice(0, 12))} · Expires ${h(new Date(link.deadline).toUTCString())}</p>
    ${
      link.state !== 'revoked'
        ? `<label>Private link to copy and share<input readonly value="${h(viewer + '/s/' + link.token + '/')}"></label>
    ${form(hidden('link', link.id) + '<button name="action" value="' + (link.state === 'active' ? 'pause' : 'resume') + '">' + (link.state === 'active' ? 'Pause' : 'Resume') + '</button> <button name="action" value="revoke">Revoke link</button>')}
    ${link.guests.map((email) => form(hidden('link', link.id) + hidden('email', email) + h(email) + ' <button name="action" value="remove">Remove access</button>')).join('')}`
        : ''
    }</section>`
      )
      .join('')}
    <h2>Create screening link</h2>${form(`<label>Label <input name="label" required maxlength="100"></label><label>Invited emails (leave blank for anyone with the link)<textarea name="emails"></textarea></label>
    <label>Optional password <input type="password" autocomplete="new-password" name="password" maxlength="200"></label>
    <label>Expires in days <input name="days" type="number" value="7" min="1" max="365" required></label>
    <label>Screening limit (blank for unlimited) <input name="limit" type="number" min="1" max="100000"></label>
    <label>Allowance <select name="scope"><option value="group">Across the link</option><option value="person">Per invited recipient</option></select></label>
    <button name="action" value="create">Create screening link</button>`)}`;
}
