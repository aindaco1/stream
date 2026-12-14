import { createHash, createHmac, randomUUID } from 'node:crypto';
import { randomToken } from '@dustwave/worker-core/crypto';

import { isProgramId, validRights } from './program-store.js';
import { openJson, sealJson } from './vault.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const retention = 30 * 86400000;
const passwordIdentity = (owner, film, id) => ['screening-password', owner, film, id];

export function screenerStore(db, key, transaction) {
  const sql = (text) => db.prepare(text);
  db.exec(`CREATE TABLE IF NOT EXISTS screening_links(id TEXT PRIMARY KEY, owner TEXT NOT NULL, film TEXT NOT NULL, revision TEXT NOT NULL,
    label TEXT NOT NULL, password TEXT, deadline INTEGER NOT NULL, allowance INTEGER, individual INTEGER NOT NULL,
    restricted INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'active', watermark INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS screening_passwords(link TEXT PRIMARY KEY, value BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS screening_funnel(owner TEXT,film TEXT,revision TEXT,day TEXT,visits INTEGER,admissions INTEGER,PRIMARY KEY(owner,film,revision,day));
    CREATE TABLE IF NOT EXISTS screening_link_daily(link TEXT,day TEXT,film TEXT,visits INTEGER DEFAULT 0,
      admissions INTEGER DEFAULT 0,starts INTEGER DEFAULT 0,seconds INTEGER DEFAULT 0,complete INTEGER DEFAULT 0,
      PRIMARY KEY(link,day,film));
    CREATE TABLE IF NOT EXISTS screening_versions(owner TEXT,film TEXT,revision TEXT,title TEXT,bucket TEXT,objectKey TEXT,duration REAL,
      PRIMARY KEY(owner,film,revision));
    CREATE INDEX IF NOT EXISTS screening_by_film ON screening_links(owner,film);
    CREATE TABLE IF NOT EXISTS screening_program_versions(owner TEXT,program TEXT,revision TEXT,title TEXT,lineup TEXT,
      PRIMARY KEY(owner,program,revision));
    CREATE TABLE IF NOT EXISTS screening_guests(link TEXT NOT NULL, email TEXT NOT NULL, PRIMARY KEY(link,email));
    CREATE TABLE IF NOT EXISTS screening_devices(link TEXT NOT NULL, device TEXT NOT NULL, email TEXT NOT NULL,
      verifiedUntil INTEGER NOT NULL, admittedUntil INTEGER NOT NULL DEFAULT 0, session TEXT, sharing INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(link,device));
    CREATE TABLE IF NOT EXISTS screening_progress(link TEXT, guest TEXT, session TEXT, film TEXT, duration INTEGER,
      covered INTEGER, seconds INTEGER, watched INTEGER, expires INTEGER, PRIMARY KEY(link,guest,session,film));
    CREATE INDEX IF NOT EXISTS screening_progress_expiry ON screening_progress(expires);
    CREATE TABLE IF NOT EXISTS screening_counts(link TEXT NOT NULL, subject TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(link,subject));
    CREATE TABLE IF NOT EXISTS screening_codes(link TEXT NOT NULL, device TEXT NOT NULL, email TEXT NOT NULL,
      digest TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(link,device));
    CREATE TABLE IF NOT EXISTS screening_proofs(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS screening_proofs_expiry ON screening_proofs(expires);
    CREATE TABLE IF NOT EXISTS screening_limits(link TEXT PRIMARY KEY, since INTEGER NOT NULL,n INTEGER NOT NULL);`);
  transaction(() => {
    for (const [table, fields] of [['screening_links', ['watermark']], ['screening_devices', ['member','sharing']]]) {
      const columns = sql('PRAGMA table_info(' + table + ')').all();
      for (const name of fields) if (!columns.some(column => column.name === name))
        db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' INTEGER NOT NULL DEFAULT 0');
    }
    if (!sql('PRAGMA table_info(screening_guests)').all().some(column => column.name === 'invitation'))
      db.exec('ALTER TABLE screening_guests ADD COLUMN invitation TEXT');
    if (!sql('PRAGMA table_info(screening_versions)').all().some(column => column.name === 'duration'))
      db.exec('ALTER TABLE screening_versions ADD COLUMN duration REAL');
    const devices = sql('PRAGMA table_info(screening_devices)').all();
    for (const name of ['counted', 'publicKey']) if (!devices.some(column => column.name === name))
      db.exec('ALTER TABLE screening_devices ADD COLUMN ' + name + ' TEXT');
  });
  const pinFilm = sql(`INSERT INTO screening_versions SELECT f.owner,f.id,f.metadata->>'$.revision',
    f.metadata->>'$.title',b.config,f.metadata->>'$.objectKey',f.metadata->>'$.duration' FROM films f JOIN buckets b ON b.id=f.bucket_id AND b.owner=f.owner
    WHERE f.owner=? AND f.id=? AND f.metadata->>'$.revision'=?
    ON CONFLICT(owner,film,revision) DO UPDATE SET duration=excluded.duration WHERE screening_versions.duration IS NULL`);
  function pinProgram(owner, programId, version) {
    const row = sql('SELECT metadata FROM programs WHERE owner=? AND id=? AND version=?').get(owner, programId, version);
    if (!row) throw Error('Program changed.');
    const program = JSON.parse(row.metadata);
    if (program.archived || !program.title || !validRights(program.rights) || program.members.filter(m => m.role === 'film').length < 2)
      throw Error('Save a title, two films and program rights first.');
    const rows = sql(`SELECT f.id,f.metadata FROM json_each(?) m JOIN films f ON f.id=m.value->>'$.filmId'
      JOIN buckets b ON b.id=f.bucket_id AND b.owner=f.owner WHERE f.owner=?`).all(JSON.stringify(program.members),owner);
    const films = new Map(rows.map(row => [row.id, JSON.parse(row.metadata)]));
    const lineup = program.members.map(({filmId,role,title}) => {
      const film = films.get(filmId);
      if (!film?.revision || film.archived || !film.objectKey || !validRights(film.rights)) throw Error('Lineup unavailable.');
      pinFilm.run(owner,filmId,film.revision);
      return {id:filmId,revision:film.revision,role,title:title || film.title};
    });
    const revision = createHash('sha256').update(JSON.stringify([program.title,lineup])).digest('base64url');
    sql('INSERT OR IGNORE INTO screening_program_versions VALUES(?,?,?,?,?)').run(owner,programId,revision,program.title,JSON.stringify(lineup));
    return revision;
  }
  const sign = (id) =>
    createHmac('sha256', key)
      .update('screening-link/' + id)
      .digest('base64url');
  const screeningToken = id => id + '.' + sign(id);
  const invitedGuest = (id, code) => sql('SELECT email FROM screening_guests WHERE link=? AND invitation=?').get(id, hash(code));
  const proofDigest = (id, device, path, challenge) => hash(JSON.stringify([id, device, path, challenge]));
  const codeDigest = (id, device, code) =>
    createHmac('sha256', key)
      .update(JSON.stringify(['screening-code', id, device, code]))
      .digest('hex');
  // Scoped to one invitation. Keep emails and the group report's recipient key out of these rows.
  const guestId = (id, email) => createHmac('sha256', key)
    .update(JSON.stringify(['screening-progress', id, email])).digest('base64url');
  const deletionKey = d => hash(d.device + '/' + guestId(d.link, d.email) + '/' + d.session);
  function watermarkCode(link, email) {
    if (!link.watermark) return;
    // The S prefix distinguishes screenings from hexadecimal rental references.
    const value = createHmac('sha256', key)
      .update(JSON.stringify(['screening-watermark', link.id, email]))
      .digest().readUInt32BE(0);
    return 'S' + value.toString(36).toUpperCase().padStart(7, '0');
  }
  function active(id) {
    return sql(`SELECT l.* FROM screening_links l WHERE l.id=? AND l.state='active' AND l.deadline>?
      AND (EXISTS(SELECT 1 FROM films f WHERE f.id=l.film AND f.owner=l.owner) OR EXISTS(SELECT 1 FROM programs p WHERE p.id=l.film AND p.owner=l.owner))`).get(id, Date.now());
  }
  function deviceFor(link, device) {
    return sql(`SELECT link, device, email, verifiedUntil, admittedUntil, session, sharing, member, publicKey
      FROM screening_devices d WHERE link=? AND device=? AND verifiedUntil>?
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
    if (!link.restricted) {
      // The empty film is the access count for the whole link, including programs.
      sql(`INSERT INTO screening_link_daily(link,day,film,visits,admissions) VALUES(?,?,'',?,?)
        ON CONFLICT(link,day,film) DO UPDATE SET visits=visits+excluded.visits,admissions=admissions+excluded.admissions`)
        .run(link.id, new Date().toISOString().slice(0, 10), visits, admissions);
      return;
    }
    sql(`INSERT INTO screening_funnel VALUES(?,?,?,date('now'),?,?) ON CONFLICT(owner,film,revision,day)
      DO UPDATE SET visits=visits+excluded.visits,admissions=admissions+excluded.admissions`).run(
      link.owner,
      link.film,
      link.revision,
      visits,
      admissions
    );
  }
  function reportFilms(link, owner, film) {
    if (!isProgramId(film)) return [{id:film}];
    const version = sql('SELECT lineup FROM screening_program_versions WHERE owner=? AND program=? AND revision=?')
      .get(owner, film, link.revision);
    return JSON.parse(version.lineup).filter(item => item.role === 'film');
  }
  function linkTotals(link, owner, film) {
    const rows = sql(`SELECT film,sum(visits) visits,sum(admissions) admissions,sum(starts) starts,
      sum(seconds) seconds,sum(complete) complete FROM screening_link_daily WHERE link=? GROUP BY film`).all(link.id);
    const access = rows.find(r => !r.film);
    const lineup = reportFilms(link, owner, film);
    return {
      visits: access?.visits ?? 0,
      admissions: access?.admissions ?? 0,
      starts: rows.reduce((sum, row) => sum + row.starts, 0),
      seconds: rows.reduce((sum, row) => sum + row.seconds, 0),
      films: lineup.map(({id, title}) => ({title, complete: rows.find(r => r.film === id)?.complete ?? 0}))
    };
  }
  function sharedProgress(link, owner, film) {
    const now = Date.now();
    const results = new Map();
    if (!link.restricted || link.deadline <= now || link.state === 'revoked') return results;
    const totals = sql(`SELECT guest,COUNT(DISTINCT session) AS starts,MAX(watched) AS last
      FROM screening_progress WHERE link=? AND expires>? GROUP BY guest`).all(link.id, now);
    if (!totals.length) return results;
    const program = isProgramId(film);
    const lineup = reportFilms(link, owner, film);
    const byFilm = new Map();
    for (const row of sql(`SELECT guest,film,MAX(covered) AS covered,MAX(duration) AS duration
      FROM screening_progress WHERE link=? AND expires>? GROUP BY guest,film`).all(link.id, now))
      byFilm.set(row.guest + '/' + row.film, row);
    for (const { guest, starts, last } of totals) {
      const films = lineup.map(({ id, title }) => {
        const row = byFilm.get(guest + '/' + id);
        return { title, covered: row?.covered || 0, duration: row?.duration || 0 };
      });
      results.set(guest, { starts, last, films, program });
    }
    return results;
  }
  return {
    // Called only for a newly accepted report, inside the audience write transaction.
    recordSharedProgress({ link, device, film, revision }, session, report) {
      if (report.startup === null || !(report.seconds || report.covered)) return;
      const current = active(link);
      const d = current?.restricted && deviceFor(current, device);
      const now = Date.now();
      if (!d?.sharing || !d.email || d.session !== session || d.admittedUntil <= now) return;
      const duration = Math.ceil(sql('SELECT duration FROM screening_versions WHERE owner=? AND film=? AND revision=?')
        .get(current.owner, film, revision)?.duration);
      // HLS and the container can round the last partial second differently.
      if (!duration || Math.abs(report.duration - duration) > 1) return;
      sql(`INSERT INTO screening_progress VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(link,guest,session,film) DO UPDATE SET
        covered=MAX(covered,excluded.covered), seconds=MAX(seconds,excluded.seconds), watched=excluded.watched
        WHERE excluded.covered>covered OR excluded.seconds>seconds`).run(
        link, guestId(link, d.email), hash('progress/' + session), film, duration, Math.min(duration, report.covered),
        report.seconds, now, Math.min(current.deadline, now + retention));
    },
    screeningVisit(id) {
      const link = active(id);
      if (link) countFunnel(link, 1, 0);
    },
    createScreener(owner, film, revision, { label, password, sharedPassword, deadline, allowance, individual, emails, invitations, id = randomUUID(), watermark = false }, programVersion) {
      return transaction(() => {
        // The form ID makes a double submit a no-op, including while delivery is pending.
        if (invitations && sql('SELECT 1 FROM screening_links WHERE id=? AND owner=? AND film=?').get(id, owner, film)) return;
        if (isProgramId(film)) revision = pinProgram(owner,film,programVersion);
        else {
          if (!sql("SELECT 1 FROM films WHERE owner=? AND id=? AND metadata->>'$.revision'=? AND metadata->>'$.archived' IS NOT 1").get(owner,film,revision))
            throw Error('Film changed.');
          pinFilm.run(owner,film,revision);
        }
        sql(`INSERT INTO screening_links(id,owner,film,revision,label,password,deadline,allowance,individual,restricted,watermark)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,owner,film,revision,label,password,deadline,allowance,Number(individual),Number(emails.length > 0),Number(watermark));
        // Viewer authentication still uses only the salted hash on screening_links.
        if (password && sharedPassword) sql('INSERT INTO screening_passwords(link,value) VALUES(?,?)')
          .run(id, sealJson(key, passwordIdentity(owner, film, id), sharedPassword));
        for (const email of emails) sql('INSERT INTO screening_guests(link,email,invitation) VALUES(?,?,?)')
          .run(id, email, invitations ? hash(invitations.get(email)) : null);
        return id;
      });
    },
    screeningToken,
    screeningPassword(owner, film, id) {
      const row = sql(`SELECT p.value FROM screening_passwords p JOIN screening_links l ON l.id=p.link
        WHERE l.owner=? AND l.film=? AND l.id=? AND l.password IS NOT NULL
        AND l.state IN ('active','paused') AND l.deadline>?`).get(owner, film, id, Date.now());
      if (!row) return null;
      try { return openJson(key, passwordIdentity(owner, film, id), row.value); }
      catch { return null; }
    },
    discardInvitations(owner, id) {
      transaction(() => {
        if (sql('DELETE FROM screening_links WHERE id=? AND owner=? AND restricted=1').run(id, owner).changes) {
          sql('DELETE FROM screening_guests WHERE link=?').run(id);
          sql('DELETE FROM screening_passwords WHERE link=?').run(id);
        }
      });
    },
    screeningProgramVersions(owner, program) {
      return sql('SELECT title,revision FROM screening_program_versions WHERE owner=? AND program=? ORDER BY rowid DESC').all(owner,program);
    },
    screeningProgramVersion(owner, program, revision) {
      const row = sql('SELECT title,lineup FROM screening_program_versions WHERE owner=? AND program=? AND revision=?').get(owner,program,revision);
      return row && {title:row.title,lineup:JSON.parse(row.lineup)};
    },
    screenProgramMember(link, device, session, index) {
      sql('UPDATE screening_devices SET member=? WHERE link=? AND device=? AND session=?').run(index,link,hash(device),session);
    },
    screenerVersion(owner, film, revision) {
      // Follow title edits only for the same cut. The link always plays its pinned media.
      const row = sql(`SELECT COALESCE(f.metadata->>'$.title',s.title) AS title,s.bucket,s.objectKey,s.duration
        FROM screening_versions s LEFT JOIN films f ON f.owner=s.owner AND f.id=s.film AND f.metadata->>'$.revision'=s.revision
        WHERE s.owner=? AND s.film=? AND s.revision=?`).get(owner, film, revision);
      return row && { ...row, id: film, revision, bucket: JSON.parse(row.bucket) };
    },
    rememberScreeningDuration(owner, film, revision, duration) {
      sql('UPDATE screening_versions SET duration=? WHERE owner=? AND film=? AND revision=? AND duration IS NULL')
        .run(duration, owner, film, revision);
    },
    screeningCleanupDue() {
      const now = Date.now();
      return Boolean(
        sql(
          `SELECT 1 FROM screening_progress WHERE expires<=? UNION ALL
           SELECT 1 FROM screening_devices WHERE verifiedUntil<? UNION ALL SELECT 1 FROM screening_codes WHERE expires<?
           UNION ALL SELECT 1 FROM screening_links l WHERE (l.deadline<=? OR l.state='revoked')
           AND (EXISTS(SELECT 1 FROM screening_guests g WHERE g.link=l.id)
             OR EXISTS(SELECT 1 FROM screening_passwords p WHERE p.link=l.id)) LIMIT 1`
        ).get(now, now, now, now)
      );
    },
    pruneScreeningDevices() {
      const now = Date.now();
      sql('DELETE FROM screening_proofs WHERE expires<=?').run(now);
      sql('DELETE FROM screening_progress WHERE expires<=?').run(now);
      sql('DELETE FROM screening_devices WHERE verifiedUntil<?').run(now);
      sql('DELETE FROM screening_codes WHERE expires<?').run(now);
      sql('DELETE FROM screening_limits WHERE since<?').run(now - 60000);
      const closed = "(SELECT id FROM screening_links WHERE deadline<=? OR state='revoked')";
      for (const table of ['screening_guests', 'screening_devices', 'screening_codes', 'screening_counts', 'screening_passwords']) {
        sql('DELETE FROM ' + table + ' WHERE link IN ' + closed).run(now);
      }
    },
    screeningLinks(owner, film) {
      return sql(
        `SELECT id,label,state,deadline,allowance,individual,revision,restricted,watermark, password IS NOT NULL AS hasPassword,
          EXISTS(SELECT 1 FROM screening_passwords p WHERE p.link=l.id) AS canRevealPassword
          FROM screening_links l WHERE owner=? AND film=? ORDER BY rowid DESC`
      )
        .all(owner, film)
        .map(row => {
          const progress = sharedProgress(row, owner, film);
          // A grant confirms access only. Use the existing browser access record,
          // never segment requests or prefetches, when playback wasn't measured.
          const guests = sql(`SELECT email, invitation IS NOT NULL AS invited, email IN (
            SELECT email FROM screening_devices WHERE link=? AND sharing=1 AND session IS NOT NULL AND verifiedUntil>?
          ) AS granted FROM screening_guests WHERE link=? ORDER BY email`).all(row.id, Date.now(), row.id).map(({ email, granted, invited }) => {
            const guest = guestId(row.id, email);
            return { email, invited: Boolean(invited), watermarkCode: watermarkCode(row, email), guest, progress: progress.get(guest),
              granted: Boolean(granted && row.state !== 'revoked') };
          });
          return { ...row, token: screeningToken(row.id), guests,
            ...(!row.restricted && { aggregate: linkTotals(row, owner, film), group: guestId(row.id, '') }),
            watermarkCode: row.restricted ? undefined : watermarkCode(row, '') };
        });
    },
    manageScreener(owner, film, id, action, email) {
      if (!sql('SELECT 1 FROM screening_links WHERE owner=? AND film=? AND id=?').get(owner, film, id))
        return false;
      if (action === 'remove')
        return transaction(() => {
          sql('DELETE FROM screening_codes WHERE link=? AND email=?').run(id, email);
          sql('DELETE FROM screening_devices WHERE link=? AND email=?').run(id, email);
          sql('DELETE FROM screening_counts WHERE link=? AND subject=?').run(id, email);
          sql('DELETE FROM screening_progress WHERE link=? AND guest=?').run(id, guestId(id, email));
          return Boolean(sql('DELETE FROM screening_guests WHERE link=? AND email=?').run(id, email).changes);
        });
      const state = { pause: 'paused', resume: 'active', revoke: 'revoked' }[action];
      return transaction(() => {
        if (state === 'revoked') {
          sql('DELETE FROM screening_progress WHERE link=?').run(id);
          sql('DELETE FROM screening_passwords WHERE link=?').run(id);
        }
        return Boolean(state && sql("UPDATE screening_links SET state=? WHERE id=? AND state!='revoked'").run(state, id).changes);
      });
    },
    screeningLink(token, deleting = false) {
      const [id, signature] = token.split('.');
      if (sign(id) !== signature) return null;
      // An already verified viewer can still delete progress from an open player after a pause.
      return deleting ? sql("SELECT * FROM screening_links WHERE id=? AND state!='revoked' AND deadline>?").get(id, Date.now()) : active(id);
    },
    usesInvitations(id) {
      return !sql('SELECT 1 FROM screening_guests WHERE link=? AND invitation IS NULL LIMIT 1').get(id);
    },
    screeningAttempt(id, code) {
      // A festival jury can arrive together. Limit password guesses per valid invitation.
      if (code) {
        if (!invitedGuest(id, code)) return null;
        id = hash(id + '/' + code);
      }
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
      if (!active(id) || !sql('SELECT 1 FROM screening_guests WHERE link=? AND email=? AND invitation IS NULL').get(id, email))
        return;
      // On older, browser-bound invitations a double click must not invalidate the first email.
      if (sql('SELECT 1 FROM screening_codes WHERE link=? AND device=? AND email=? AND expires>?')
        .get(id, hash(device), email, Date.now() + 14 * 60000)) return;
      const code = randomToken();
      sql('INSERT OR REPLACE INTO screening_codes VALUES(?,?,?,?,?)').run(
        id,
        hash(device),
        email,
        codeDigest(id, device, code),
        Date.now() + 15 * 60000
      );
      return code;
    },
    // Multiple tabs may have outstanding challenges. Consume each proof only once.
    screeningProof(id, device, path) {
      const challenge = randomToken();
      const digest = proofDigest(id, device, path, challenge);
      const now = Date.now();
      sql('DELETE FROM screening_proofs WHERE expires<=?').run(now);
      sql('INSERT INTO screening_proofs VALUES(?,?)').run(digest, now + 120000);
      return challenge;
    },
    consumeScreeningProof(id, device, path, challenge) {
      const digest = proofDigest(id, device, path, challenge);
      return sql('DELETE FROM screening_proofs WHERE digest=? AND expires>?').run(digest, Date.now()).changes === 1;
    },
    verifyScreeningDevice(id, device, code, invitation = false, nextDevice = device, publicKey = null) {
      return transaction(() => {
        const link = active(id);
        if (!link || (link.restricted && !/^[\w-]{43}$/.test(code))) return false;
        const guest = invitation
          ? invitedGuest(id, code)
          : link.restricted ? sql(
              'DELETE FROM screening_codes WHERE link=? AND device=? AND digest=? AND expires>? RETURNING email'
            ).get(id, hash(device), codeDigest(id, device, code), Date.now())
          : { email: '' };
        if (
          !guest ||
          (link.restricted &&
            !sql('SELECT 1 FROM screening_guests WHERE link=? AND email=?').get(id, guest.email))
        )
          return false;
        // Keep the same guest's admission and position when they reopen their invitation.
        const rotated = sql(`UPDATE screening_devices SET device=?, verifiedUntil=?, publicKey=?
          WHERE link=? AND device=? AND email=? AND verifiedUntil>? AND (publicKey IS NULL OR publicKey=?)`)
          .run(hash(nextDevice), link.deadline, publicKey, id, hash(device), guest.email, Date.now(), publicKey);
        if (!rotated.changes)
          sql('INSERT OR REPLACE INTO screening_devices(link,device,email,verifiedUntil,publicKey) VALUES(?,?,?,?,?)')
            .run(id, hash(nextDevice), guest.email, link.deadline, publicKey);
        return true;
      });
    },
    screeningAccess(id, device, includeActions = false) {
      const link = active(id);
      if (!link) return null;
      const d = deviceFor(link, device);
      if (!d) return null;
      const admitted = d.admittedUntil > Date.now();
      // Upgrade a still-valid 24-hour browser grant without reopening a finished screening.
      const renewCookie = d.verifiedUntil < link.deadline;
      if (renewCookie)
        sql('UPDATE screening_devices SET verifiedUntil=?, admittedUntil=? WHERE link=? AND device=?')
          .run(link.deadline, admitted ? link.deadline : 0, id, d.device);
      const canDelete = includeActions && link.restricted && d.email && (d.sharing || sql(
        'SELECT 1 FROM screening_progress WHERE link=? AND guest=? AND expires>? LIMIT 1'
      ).get(id, guestId(id, d.email), Date.now()));
      return {
        renewCookie,
        publicKey: d.publicKey,
        startKey: createHmac('sha256', key).update('screening-start/' + id + '/' + d.device).digest('base64url'),
        mediaPath: admitted ? createHmac('sha256', key).update('screening-play/' + id + '/' + d.device + '/' + d.session).digest('base64url') + '/' : null,
        session: admitted ? d.session : null,
        sharing: Boolean(d.sharing && admitted),
        deletionKey: canDelete ? deletionKey(d) : undefined,
        remaining: balance(link, d.email),
        member: d.member,
        watermarkCode: watermarkCode(link, d.email),
        verifiedRecipient: d.email
          ? createHmac('sha256', key)
              .update(JSON.stringify(['audience', link.owner, link.film, d.email]))
              .digest('hex')
          : null
      };
    },
    forgetScreeningProgress(id, device, token) {
      return transaction(() => {
        const d = deviceFor({ id, restricted: 1 }, device);
        if (!d?.email || token !== deletionKey(d)) return false;
        sql('UPDATE screening_devices SET admittedUntil=0, session=NULL, sharing=0 WHERE link=? AND email=?').run(id, d.email);
        sql('DELETE FROM screening_progress WHERE link=? AND guest=?').run(id, guestId(id, d.email));
        return true;
      });
    },
    admitScreening(id, device) {
      return transaction(() => {
        const link = active(id);
        const d = link && deviceFor(link, device);
        if (!d) return false;
        if (d.admittedUntil > Date.now()) return true;
        if (balance(link, d.email) === 0) return false;
        // A resumed session retains the reporting terms it started with.
        const sharing = Boolean(link.restricted && d.email);
        sql('INSERT INTO screening_counts VALUES(?,?,1) ON CONFLICT(link,subject) DO UPDATE SET n=n+1').run(
          id,
          link.individual ? d.email : '*'
        );
        countFunnel(link, 0, 1);
        sql(
          'UPDATE screening_devices SET member=0,admittedUntil=?,session=?,sharing=?,counted=NULL WHERE link=? AND device=?'
        ).run(link.deadline, randomUUID(), Number(sharing), id, d.device);
        return true;
      });
    },
    finishScreening(id, device, session) {
      sql('UPDATE screening_devices SET admittedUntil=0, counted=NULL WHERE link=? AND device=? AND session=?').run(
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
