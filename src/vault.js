import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Keep the existing provider record format. Authenticate the record identity
// so a ciphertext copied to another owner, purpose or link won't open there.
export function sealJson(key, identity, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(identity)));
  const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(data))), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function openJson(key, identity, value) {
  const bytes = Buffer.from(value);
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(JSON.stringify(identity)));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]));
}
