import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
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
    (form.scope !== undefined && !['group', 'person'].includes(form.scope)) ||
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
  }, film.version);
}
