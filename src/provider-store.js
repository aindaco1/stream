import { openJson, sealJson } from './vault.js';

export function providerStore(db, key) {
  db.exec(`CREATE TABLE IF NOT EXISTS provider_state (
    owner TEXT NOT NULL, service TEXT NOT NULL, account TEXT NOT NULL, value BLOB NOT NULL,
    PRIMARY KEY(owner,service,account))`);
  return {
    saveProvider(owner, service, account, data) {
      db.prepare('INSERT OR REPLACE INTO provider_state VALUES(?,?,?,?)').run(
        owner,
        service,
        account,
        sealJson(key, [owner, service, account], data)
      );
    },
    providerData(owner, service, account) {
      const row = db
        .prepare('SELECT value FROM provider_state WHERE owner=? AND service=? AND account=?')
        .get(owner, service, account);
      return row ? openJson(key, [owner, service, account], row.value) : null;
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
