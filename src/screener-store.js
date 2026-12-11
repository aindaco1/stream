import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const hour = 3600000;

export function screenerStore(db, key, transaction) {
  const sql = (text) => db.prepare(text);
  db.exec(`CREATE TABLE IF NOT EXISTS screening_links(id TEXT PRIMARY KEY, owner TEXT NOT NULL, film TEXT NOT NULL, revision TEXT NOT NULL,
    label TEXT NOT NULL, password TEXT, deadline INTEGER NOT NULL, allowance INTEGER, individual INTEGER NOT NULL,
    restricted INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'active');
    CREATE TABLE IF NOT EXISTS screening_funnel(owner TEXT,film TEXT,revision TEXT,day TEXT,visits INTEGER,admissions INTEGER,PRIMARY KEY(owner,film,revision,day));
    CREATE TABLE IF NOT EXISTS screening_versions(owner TEXT,film TEXT,revision TEXT,title TEXT,bucket TEXT,objectKey TEXT,
      PRIMARY KEY(owner,film,revision));
    CREATE INDEX IF NOT EXISTS screening_by_film ON screening_links(owner,film);
    CREATE TABLE IF NOT EXISTS screening_guests(link TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY(link,email));
    CREATE TABLE IF NOT EXISTS screening_devices(link TEXT NOT NULL, device TEXT NOT NULL, email TEXT NOT NULL,
      verifiedUntil INTEGER NOT NULL, admittedUntil INTEGER NOT NULL DEFAULT 0, session TEXT, PRIMARY KEY(link,device));
    CREATE TABLE IF NOT EXISTS screening_counts(link TEXT NOT NULL, subject TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(link,subject));
    CREATE TABLE IF NOT EXISTS screening_codes(link TEXT NOT NULL, device TEXT NOT NULL, email TEXT NOT NULL,
      digest TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(link,device));
    CREATE TABLE IF NOT EXISTS screening_limits(link TEXT PRIMARY KEY, since INTEGER NOT NULL,n INTEGER NOT NULL);`);
  const sign = (id) =>
    createHmac('sha256', key)
      .update('screening-link/' + id)
      .digest('base64url');
  const codeDigest = (id, device, code) =>
    createHmac('sha256', key)
      .update(JSON.stringify(['screening-code', id, device, code]))
      .digest('hex');
  function active(id) {
    return sql(`SELECT l.* FROM screening_links l JOIN films f ON f.id=l.film AND f.owner=l.owner
      WHERE l.id=? AND l.state='active' AND l.deadline>?`).get(id, Date.now());
  }
  function deviceFor(link, device) {
    return sql(`SELECT d.* FROM screening_devices d WHERE link=? AND device=? AND verifiedUntil>?
      AND (?=0 OR EXISTS(SELECT 1 FROM screening_guests g WHERE g.link=d.link AND g.email=d.email))`).get(
      link.id,
      hash(device),
      Date.now(),
      link.restricted
    );
  }
  function balance(link, email) {
    const n =
      sql('SELECT n FROM screening_counts WHERE link=? AND subject=?').get(
        link.id,
        link.individual ? email : '*'
      )?.n ?? 0;
    return link.allowance === null ? null : Math.max(0, link.allowance - n);
  }
  function countFunnel(link, visits, admissions) {
    sql(`INSERT INTO screening_funnel VALUES(?,?,?,date('now'),?,?) ON CONFLICT(owner,film,revision,day)
      DO UPDATE SET visits=visits+excluded.visits,admissions=admissions+excluded.admissions`).run(
      link.owner,
      link.film,
      link.revision,
      visits,
      admissions
    );
  }
  return {
    screeningVisit(id) {
      const link = active(id);
      if (link) countFunnel(link, 1, 0);
    },
    createScreener(owner, film, revision, { label, password, deadline, allowance, individual, emails }) {
      const id = randomUUID();
      return transaction(() => {
        const result =
          sql(`INSERT INTO screening_links(id,owner,film,revision,label,password,deadline,allowance,individual,restricted)
          SELECT ?,owner,id,?,?,?,?,?,?,? FROM films WHERE id=? AND owner=? AND json_extract(metadata,'$.revision')=?`).run(
            id,
            revision,
            label,
            password,
            deadline,
            allowance,
            Number(individual),
            Number(emails.length > 0),
            film,
            owner,
            revision
          );
        if (!result.changes) throw Error('Film changed.');
        sql(`INSERT OR IGNORE INTO screening_versions SELECT f.owner,f.id,?,json_extract(f.metadata,'$.title'),b.config,json_extract(f.metadata,'$.objectKey')
          FROM films f JOIN buckets b ON b.id=f.bucket_id AND b.owner=f.owner WHERE f.owner=? AND f.id=?`).run(
          revision,
          owner,
          film
        );
        for (const email of emails) sql('INSERT INTO screening_guests VALUES(?,?)').run(id, email);
        return id;
      });
    },
    screenerVersion(owner, film, revision) {
      const row = sql(
        'SELECT title,bucket,objectKey FROM screening_versions WHERE owner=? AND film=? AND revision=?'
      ).get(owner, film, revision);
      return row && { ...row, id: film, revision, bucket: JSON.parse(row.bucket) };
    },
    screeningCleanupDue() {
      const now = Date.now();
      return Boolean(
        sql(
          `SELECT 1 FROM screening_devices WHERE verifiedUntil<? UNION ALL SELECT 1 FROM screening_codes WHERE expires<?
           UNION ALL SELECT 1 FROM screening_links l WHERE (l.deadline<? OR l.state='revoked')
           AND EXISTS(SELECT 1 FROM screening_guests g WHERE g.link=l.id) LIMIT 1`
        ).get(now, now, now)
      );
    },
    pruneScreeningDevices() {
      const now = Date.now();
      sql('DELETE FROM screening_devices WHERE verifiedUntil<?').run(now);
      sql('DELETE FROM screening_codes WHERE expires<?').run(now);
      const closed = "(SELECT id FROM screening_links WHERE deadline<=? OR state='revoked')";
      for (const table of ['screening_guests', 'screening_devices', 'screening_codes', 'screening_counts']) {
        sql('DELETE FROM ' + table + ' WHERE link IN ' + closed).run(now);
      }
    },
    screeningLinks(owner, film) {
      return sql(
        'SELECT id,label,state,deadline,allowance,individual,revision,restricted FROM screening_links WHERE owner=? AND film=? ORDER BY rowid DESC'
      )
        .all(owner, film)
        .map((row) => ({
          ...row,
          token: row.id + '.' + sign(row.id),
          guests: sql('SELECT email FROM screening_guests WHERE link=? ORDER BY email')
            .all(row.id)
            .map((g) => g.email)
        }));
    },
    manageScreener(owner, film, id, action, email) {
      if (!sql('SELECT 1 FROM screening_links WHERE owner=? AND film=? AND id=?').get(owner, film, id))
        return false;
      if (action === 'remove')
        return transaction(() => {
          sql('DELETE FROM screening_codes WHERE link=? AND email=?').run(id, email);
          sql('DELETE FROM screening_devices WHERE link=? AND email=?').run(id, email);
          sql('DELETE FROM screening_counts WHERE link=? AND subject=?').run(id, email);
          return Boolean(sql('DELETE FROM screening_guests WHERE link=? AND email=?').run(id, email).changes);
        });
      const state = { pause: 'paused', resume: 'active', revoke: 'revoked' }[action];
      return Boolean(
        state &&
        sql("UPDATE screening_links SET state=? WHERE id=? AND state!='revoked'").run(state, id).changes
      );
    },
    screeningLink(token) {
      const [id, signature] = token.split('.');
      return sign(id) === signature ? active(id) : null;
    },
    screeningAttempt(id) {
      const now = Date.now();
      const row = sql(`INSERT INTO screening_limits VALUES(?,?,1) ON CONFLICT(link) DO UPDATE SET
        n=CASE WHEN since<? THEN 1 ELSE n+1 END,since=CASE WHEN since<? THEN excluded.since ELSE since END RETURNING n`).get(
        id,
        now,
        now - 60000,
        now - 60000
      );
      return row.n <= 24;
    },
    screeningChallenge(id, device, email) {
      if (!active(id) || !sql('SELECT 1 FROM screening_guests WHERE link=? AND email=?').get(id, email))
        return;
      const code = String(randomInt(100000000)).padStart(8, '0');
      sql('INSERT OR REPLACE INTO screening_codes VALUES(?,?,?,?,?)').run(
        id,
        hash(device),
        email,
        codeDigest(id, device, code),
        Date.now() + 15 * 60000
      );
      return code;
    },
    verifyScreeningDevice(id, device, code) {
      return transaction(() => {
        const link = active(id);
        if (!link) return false;
        const guest = link.restricted
          ? sql(
              'DELETE FROM screening_codes WHERE link=? AND device=? AND digest=? AND expires>? RETURNING email'
            ).get(id, hash(device), codeDigest(id, device, code), Date.now())
          : { email: '' };
        if (
          !guest ||
          (link.restricted &&
            !sql('SELECT 1 FROM screening_guests WHERE link=? AND email=?').get(id, guest.email))
        )
          return false;
        sql(`INSERT INTO screening_devices(link,device,email,verifiedUntil) VALUES(?,?,?,?) ON CONFLICT(link,device)
          DO UPDATE SET verifiedUntil=excluded.verifiedUntil, email=excluded.email, admittedUntil=CASE WHEN email=excluded.email THEN admittedUntil ELSE 0 END`).run(
          id,
          hash(device),
          guest.email,
          Math.min(link.deadline, Date.now() + 24 * hour)
        );
        return true;
      });
    },
    screeningAccess(id, device) {
      const link = active(id);
      if (!link) return null;
      const d = deviceFor(link, device);
      if (!d) return null;
      return {
        session: d.admittedUntil > Date.now() ? d.session : null,
        remaining: balance(link, d.email),
        verifiedRecipient: d.email
          ? createHmac('sha256', key)
              .update(JSON.stringify(['audience', link.owner, link.film, d.email]))
              .digest('hex')
          : null
      };
    },
    admitScreening(id, device) {
      return transaction(() => {
        const link = active(id);
        const d = link && deviceFor(link, device);
        if (!d) return false;
        if (d.admittedUntil > Date.now()) return true;
        if (balance(link, d.email) === 0) return false;
        sql('INSERT INTO screening_counts VALUES(?,?,1) ON CONFLICT(link,subject) DO UPDATE SET n=n+1').run(
          id,
          link.individual ? d.email : '*'
        );
        countFunnel(link, 0, 1);
        const end = Math.min(link.deadline, Date.now() + 24 * hour);
        sql(
          'UPDATE screening_devices SET admittedUntil=?,verifiedUntil=?,session=? WHERE link=? AND device=?'
        ).run(end, end, randomUUID(), id, d.device);
        return true;
      });
    },
    finishScreening(id, device, session) {
      sql('UPDATE screening_devices SET admittedUntil=0 WHERE link=? AND device=? AND session=?').run(
        id,
        hash(device),
        session
      );
    },
    screeningMediaKey(id, session) {
      return createHmac('sha256', key)
        .update('screening-media/' + id + '/' + session)
        .digest('hex')
        .slice(0, 32);
    }
  };
}
