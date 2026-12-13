import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function providerStore(db, key) {
  db.exec(`CREATE TABLE IF NOT EXISTS provider_state (
    owner TEXT NOT NULL, service TEXT NOT NULL, account TEXT NOT NULL, value BLOB NOT NULL,
    PRIMARY KEY(owner,service,account))`);
  return {
    saveProvider(owner, service, account, data) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(JSON.stringify([owner, service, account])));
      const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(data))), cipher.final()]);
      db.prepare('INSERT OR REPLACE INTO provider_state VALUES(?,?,?,?)').run(
        owner,
        service,
        account,
        Buffer.concat([iv, cipher.getAuthTag(), body])
      );
    },
    providerData(owner, service, account) {
      const row = db
        .prepare('SELECT value FROM provider_state WHERE owner=? AND service=? AND account=?')
        .get(owner, service, account);
      if (!row) return null;
      const bytes = Buffer.from(row.value);
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(JSON.stringify([owner, service, account])));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]));
    },
    clearProvider(owner, service, account) {
      db.prepare('DELETE FROM provider_state WHERE owner=? AND service=? AND account=?').run(
        owner,
        service,
        account
      );
    }
  };
}
