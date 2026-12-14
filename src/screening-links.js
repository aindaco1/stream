import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { emailSeparator, invitationLimit, mailbox } from './mailbox.js';
import { sendStreamEmail, screeningEmail } from './stream-email.js';
import { validRights } from './program-store.js';
const scrypt = promisify(derive);

export async function passwordMatches(value, encoded) {
  if (!encoded) return true;
  if (typeof value !== 'string' || value.length > 200) return false;
  const [salt, digest] = encoded.split('.');
  return timingSafeEqual(await scrypt(value, salt, 32), Buffer.from(digest, 'hex'));
}

export class InvitationError extends Error {}

export async function createScreeningLink(store, owner, film, form, delivery) {
  const label = form.label?.trim(),
    password = form.password || '';
  const addresses = (form.emails || '').trim();
  const emails = [...new Set(addresses.split(emailSeparator).filter(Boolean).map(value => mailbox(value)?.toLowerCase()))];
  const days = Number(form.days),
    allowance = form.limit ? Number(form.limit) : null;
  if (
    !validRights(film.rights) ||
    !label ||
    label.length > 100 ||
    password.length > 200 ||
    (addresses && !emails.length) ||
    emails.length > invitationLimit ||
    emails.some((e) => !e) ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 365 ||
    (allowance !== null && (!Number.isInteger(allowance) || allowance < 1 || allowance > 100000)) ||
    (form.scope !== undefined && !['group', 'person'].includes(form.scope)) ||
    (form.watermark !== undefined && !['off', 'on'].includes(form.watermark)) ||
    (form.scope === 'person' && !emails.length)
  )
    throw Error('Check the label, recipients, expiry and screening allowance.');
  const salt = randomBytes(16).toString('hex');
  const deadline = Date.now() + days * 86400000;
  const invitations = delivery && emails.length
    ? new Map(emails.map(email => [email, randomBytes(32).toString('base64url')]))
    : null;
  if (invitations && !delivery.from) throw new InvitationError();
  const id = store.createScreener(owner, film.id, film.revision, {
    id: invitations && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(form.requestId) ? form.requestId : undefined,
    invitations,
    label,
    emails,
    deadline,
    allowance,
    individual: form.scope === 'person',
    watermark: form.watermark === 'on',
    sharedPassword: password,
    password: password ? salt + '.' + (await scrypt(password, salt, 32)).toString('hex') : null
  }, film.version);
  if (!id || !invitations) return id;
  try {
    const url = delivery.viewer + '/s/' + store.screeningToken(id) + '/invite#magic-link=';
    const payload = emails.map(email => ({
      from: delivery.from, to: [email],
      ...screeningEmail(url + invitations.get(email), {title: film.title, deadline, password})
    }));
    const response = await sendStreamEmail({
      key: delivery.key, fetchImpl: delivery.fetchImpl, payload, idempotencyKey: 'screening-' + id
    });
    await response.body?.cancel();
    if (!response.ok) throw new InvitationError();
  } catch {
    store.discardInvitations(owner, id);
    throw new InvitationError();
  }
  return id;
}
