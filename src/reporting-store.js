import { randomUUID } from 'node:crypto';

const hour = 3600000;

// The workspace and scheduled Worker share this lock. In particular, only
// one of them may exchange a rotating refresh token at a time.
export function reportingStore(db, transaction, providers) {
  db.exec(`CREATE TABLE IF NOT EXISTS reporting_checks (
    owner TEXT NOT NULL, account TEXT NOT NULL, due INTEGER NOT NULL DEFAULT 0,
    lease TEXT, until_ms INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(owner,account))`);
  return {
    dueReports() {
      // A left join picks up reporting connections made before scheduling existed.
      return db.prepare(`SELECT p.owner, p.account, b.config FROM provider_state p
        JOIN makers m ON m.id=p.owner JOIN buckets b ON b.id=m.bucket_id AND b.owner=m.id
        LEFT JOIN reporting_checks c ON c.owner=p.owner AND c.account=p.account
        WHERE p.service='cf-report' AND p.account=b.config->>'$.accountId'
          AND EXISTS(SELECT 1 FROM provider_state k WHERE k.owner=p.owner AND k.account=p.account
            AND k.service IN ('cf-usage','cf-token'))
          AND COALESCE(c.due,0)<=? AND COALESCE(c.until_ms,0)<=?
        ORDER BY COALESCE(c.due,0) LIMIT 4`).all(Date.now(), Date.now())
        .map(row => ({ owner: row.owner, bucket: JSON.parse(row.config) }));
    },
    claimReport(owner, account, automatic) {
      const now = Date.now(), lease = randomUUID();
      const changed = db.prepare(`INSERT INTO reporting_checks(owner,account,lease,until_ms) VALUES(?,?,?,?)
        ON CONFLICT(owner,account) DO UPDATE SET lease=excluded.lease, until_ms=excluded.until_ms
        WHERE until_ms<=? AND (?=0 OR due<=?)`).run(owner, account, lease, now + 120000, now, Number(automatic), now);
      return changed.changes ? lease : null;
    },
    finishReport(owner, account, lease, { report, grant, token, failed }) {
      return transaction(() => {
        const released = db.prepare(`UPDATE reporting_checks SET lease=NULL, until_ms=0,
          due=COALESCE(?,due), failed=COALESCE(?,failed) WHERE owner=? AND account=? AND lease=?`)
          .run(report ? Date.now() + 6 * hour : failed ? Date.now() + hour : null,
            report ? 0 : failed ? 1 : null, owner, account, lease);
        if (!released.changes) return false;
        if (grant) providers.saveProvider(owner, 'cf-usage', account, grant);
        if (token) providers.saveProvider(owner, 'cf-token', account, token);
        if (report) providers.saveProvider(owner, 'cf-report', account, report);
        return true;
      });
    },
    reportFailed(owner, account) {
      return Boolean(db.prepare('SELECT failed FROM reporting_checks WHERE owner=? AND account=?').get(owner, account)?.failed);
    },
    disconnectReport(owner, account) {
      return transaction(() => {
        const grant = providers.providerData(owner, 'cf-usage', account);
        // Invalidate any in-flight read before it can restore the connection.
        db.prepare('DELETE FROM reporting_checks WHERE owner=? AND account=?').run(owner, account);
        for (const service of ['cf-oauth', 'cf-usage', 'cf-token', 'cf-report'])
          providers.clearProvider(owner, service, account);
        return grant;
      });
    }
  };
}
