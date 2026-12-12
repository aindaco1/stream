import { randomUUID } from 'node:crypto';

export function vimeoStore(db, transaction) {
  const sql = (s) => db.prepare(s);
  db.exec(`CREATE TABLE IF NOT EXISTS vimeo_jobs(
    id TEXT PRIMARY KEY,owner TEXT NOT NULL,account TEXT NOT NULL,source TEXT NOT NULL,version TEXT NOT NULL,
    item TEXT NOT NULL,bucket TEXT NOT NULL,rights TEXT NOT NULL,status TEXT NOT NULL,lease TEXT,until INTEGER NOT NULL DEFAULT 0,
    nextAt INTEGER NOT NULL DEFAULT 0,error TEXT,done INTEGER NOT NULL DEFAULT 0,
    UNIQUE(owner,account,source,version));
    CREATE TABLE IF NOT EXISTS vimeo_library(owner TEXT, batch TEXT,source TEXT,item TEXT,selected INTEGER DEFAULT 0,
      PRIMARY KEY(owner,batch,source));
    CREATE TABLE IF NOT EXISTS vimeo_indexes(owner TEXT PRIMARY KEY,account TEXT,batch TEXT,status TEXT,page INTEGER,lease TEXT,until INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS vimeo_selections(owner TEXT,batch TEXT,version INTEGER NOT NULL,PRIMARY KEY(owner,batch));
    CREATE TABLE IF NOT EXISTS vimeo_cooldowns(account TEXT PRIMARY KEY, until INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS vimeo_selected_source ON vimeo_library(owner,source) WHERE selected=1;
    CREATE INDEX IF NOT EXISTS vimeo_work ON vimeo_jobs(status,nextAt,until)`);
  function owned(job, lease) {
    return sql("SELECT 1 FROM vimeo_jobs WHERE id=? AND lease=? AND status='working' AND until>?").get(
      job,
      lease,
      Date.now()
    );
  }
  const eligible =
    "json_extract(item,'$.reason')='' AND NOT EXISTS(SELECT 1 FROM vimeo_jobs j WHERE j.owner=vimeo_library.owner AND j.account=? AND j.source=vimeo_library.source AND j.version=json_extract(vimeo_library.item,'$.version') AND j.status!='cancelled')";
  return {
    vimeoStartIndex(owner, account) {
      transaction(() => {
        const current = sql('SELECT status,account,batch FROM vimeo_indexes WHERE owner=?').get(owner);
        if (current?.account === account && current.status === 'loading') return;
        // Keep selections from the last complete index until the replacement is ready.
        if (current?.status === 'ready' || current?.account !== account) {
          const previous = current?.account === account ? current.batch : '';
          sql('DELETE FROM vimeo_library WHERE owner=? AND batch!=?').run(owner, previous);
          sql('DELETE FROM vimeo_selections WHERE owner=? AND batch!=?').run(owner, previous);
        } else if (current) {
          sql('DELETE FROM vimeo_library WHERE owner=? AND batch=?').run(owner, current.batch);
        }
        sql(
          "INSERT OR REPLACE INTO vimeo_indexes(owner,account,batch,status,page) VALUES(?,?,?,'loading',1)"
        ).run(owner, account, randomUUID());
      });
    },
    vimeoIndex(owner, account) {
      return sql('SELECT batch,status,page FROM vimeo_indexes WHERE owner=? AND account=?').get(
        owner,
        account
      );
    },
    vimeoClaimIndex() {
      const now = Date.now();
      return sql(`UPDATE vimeo_indexes SET lease=?,until=? WHERE owner=(SELECT i.owner FROM vimeo_indexes i
        WHERE i.status='loading' AND i.until<=? AND NOT EXISTS(SELECT 1 FROM vimeo_cooldowns c WHERE c.account=i.account AND c.until>?)
        AND NOT EXISTS(SELECT 1 FROM vimeo_jobs j WHERE j.account=i.account AND j.lease IS NOT NULL AND j.until>?)
        ORDER BY i.page LIMIT 1) RETURNING owner,account,batch,page,lease`).get(
        randomUUID(),
        now + 120000,
        now,
        now,
        now
      );
    },
    vimeoIndexPage(owner, batch, lease, items, more) {
      transaction(() => {
        const saved = sql(
          'UPDATE vimeo_indexes SET status=?,page=page+1,lease=NULL,until=0 WHERE owner=? AND batch=? AND lease=?'
        ).run(more ? 'loading' : 'ready', owner, batch, lease);
        if (!saved.changes) return;
        for (const item of items)
          sql(`INSERT OR IGNORE INTO vimeo_library(owner,batch,source,item,selected) VALUES(?,?,?,?,
            EXISTS(SELECT 1 FROM vimeo_library WHERE owner=? AND batch!=? AND source=? AND selected=1 AND json_extract(item,'$.version')=?))`)
            .run(owner, batch, item.id, JSON.stringify({ ...item, draftId: 'f-' + randomUUID() }), owner, batch, item.id, item.version);
        if (!more) {
          sql('DELETE FROM vimeo_library WHERE owner=? AND batch!=?').run(owner, batch);
          sql('DELETE FROM vimeo_selections WHERE owner=? AND batch!=?').run(owner, batch);
        }
      });
    },
    vimeoIndexError(owner, batch, lease, backoff) {
      sql('UPDATE vimeo_indexes SET status=?,lease=NULL,until=0 WHERE owner=? AND batch=? AND lease=?').run(
        backoff ? 'loading' : 'error',
        owner,
        batch,
        lease
      );
    },
    vimeoBackoff(account, wait) {
      sql(
        'INSERT INTO vimeo_cooldowns VALUES(?,?) ON CONFLICT(account) DO UPDATE SET until=max(until,excluded.until)'
      ).run(account, Date.now() + wait);
    },
    vimeoCooling(account) {
      return Boolean(
        sql('SELECT 1 FROM vimeo_cooldowns WHERE account=? AND until>?').get(account, Date.now())
      );
    },
    vimeoClearLibrary(owner, batch) {
      sql('DELETE FROM vimeo_selections WHERE owner=? AND batch!=?').run(owner, batch);
      sql('DELETE FROM vimeo_library WHERE owner=? AND batch!=?').run(owner, batch);
    },
    vimeoList(owner, batch, account, page, folder = '') {
      const filter = "owner=? AND batch=? AND (?='' OR json_extract(item,'$.folderId')=?)";
      const rows = sql(`SELECT l.item,l.selected, j.id AS jobId,j.status,j.error,
        EXISTS(SELECT 1 FROM vimeo_jobs prior WHERE prior.owner=l.owner AND prior.account=? AND prior.source=l.source
          AND prior.status='ready' AND prior.version!=json_extract(l.item,'$.version')) AS changed
        FROM vimeo_library l LEFT JOIN vimeo_jobs j ON j.owner=l.owner AND j.account=? AND j.source=l.source AND j.version=json_extract(l.item,'$.version')
        WHERE l.owner=? AND l.batch=? AND (?='' OR json_extract(l.item,'$.folderId')=?)
        ORDER BY json_extract(l.item,'$.folder') COLLATE NOCASE, json_extract(l.item,'$.title') COLLATE NOCASE, l.source LIMIT 50 OFFSET ?`)
        .all(account, account, owner, batch, folder, folder, (page - 1) * 50)
        .map(({item, selected, changed, jobId, status, error}) => {
          const video = JSON.parse(item);
          return { ...video, selected, changed, eligible: Number(!video.reason && (!status || status === 'cancelled')),
            job: jobId ? { id: jobId, status, error } : null };
        });
      const totals = sql('SELECT count(*) AS n FROM vimeo_library WHERE ' + filter).get(
        owner,
        batch,
        folder,
        folder
      );
      const summary = sql(
        `SELECT count(*) AS eligibleCount, coalesce(sum(json_extract(item,'$.size')),0) AS eligibleBytes,
          coalesce(sum(selected),0) AS count, coalesce(sum(selected * json_extract(item,'$.size')),0) AS bytes,
          coalesce(sum(selected * (json_extract(item,'$.original')=0)),0) AS copies,
          min(CASE WHEN selected=1 AND json_extract(item,'$.original')=0 THEN json_extract(item,'$.title') END) AS copyTitle
          FROM vimeo_library WHERE owner=? AND batch=? AND ` + eligible
      ).get(owner, batch, account);
      const selectionVersion =
        sql('SELECT version FROM vimeo_selections WHERE owner=? AND batch=?').get(owner, batch)?.version || 0;
      return { rows, total: totals.n, summary, selectionVersion };
    },
    vimeoSelect(owner, batch, account, mode, visible, selected, folder, expectedVersion) {
      return transaction(() => {
        if (!sql("SELECT 1 FROM vimeo_indexes WHERE owner=? AND account=? AND batch=? AND status='ready'").get(owner, account, batch)) return null;
        const version = sql('SELECT version FROM vimeo_selections WHERE owner=? AND batch=?').get(owner, batch)?.version || 0;
        if (expectedVersion !== undefined && expectedVersion !== version) return null;
        sql(
          'INSERT INTO vimeo_selections VALUES(?,?,1) ON CONFLICT(owner,batch) DO UPDATE SET version=version+1'
        ).run(owner, batch);
        if (mode === 'page') {
          for (const id of visible)
            sql(
              'UPDATE vimeo_library SET selected=? WHERE owner=? AND batch=? AND source=? AND ' + eligible
            ).run(Number(selected.includes(id)), owner, batch, id, account);
        } else {
          sql(
            "UPDATE vimeo_library SET selected=? WHERE owner=? AND batch=? AND (?='' OR json_extract(item,'$.folderId')=?) AND " +
              eligible
          ).run(
            Number(mode !== 'clear'),
            owner,
            batch,
            mode === 'folder' ? folder : '',
            mode === 'folder' ? folder : '',
            account
          );
        }
        return version + 1;
      });
    },
    vimeoQueueSelection(
      owner,
      batch,
      account,
      bucket,
      rights,
      expectedCount,
      expectedBytes,
      expectedVersion
    ) {
      return transaction(() => {
        if (
          !sql("SELECT 1 FROM vimeo_indexes WHERE owner=? AND account=? AND batch=? AND status='ready'").get(
            owner,
            account,
            batch
          )
        )
          return false;
        if (
          expectedVersion !==
          (sql('SELECT version FROM vimeo_selections WHERE owner=? AND batch=?').get(owner, batch)?.version ||
            0)
        )
          return false;
        const from = ' FROM vimeo_library WHERE owner=? AND batch=? AND selected=1 AND ' + eligible;
        const args = [owner, batch, account];
        const totals = sql("SELECT count(*) AS n,sum(json_extract(item,'$.size')) AS bytes" + from).get(
          ...args
        );
        if (!totals.n || totals.n !== expectedCount || totals.bytes !== expectedBytes) return false;
        // Freeze the confirmed selection in SQLite without loading a filmmaker's entire library into memory.
        sql(
          `INSERT INTO vimeo_jobs(id,owner,account,source,version,item,bucket,rights,status)
          SELECT json_extract(item,'$.draftId'),owner,?,source,json_extract(item,'$.version'),item,?,?,'queued'` +
            from +
            ` ON CONFLICT(owner,account,source,version) DO UPDATE SET id=excluded.id,bucket=excluded.bucket,
          rights=excluded.rights,item=excluded.item,status='queued',lease=NULL,until=0,nextAt=0,done=0,error=NULL
          WHERE status='cancelled'`
        ).run(account, JSON.stringify(bucket), JSON.stringify(rights), ...args);
        sql('UPDATE vimeo_library SET selected=0 WHERE owner=? AND batch=?').run(owner, batch);
        return true;
      });
    },
    vimeoJobs(owner, page = 1) {
      return sql(
        'SELECT id,account,source,version,item,status,error,done FROM vimeo_jobs WHERE owner=? ORDER BY rowid DESC LIMIT 100 OFFSET ?'
      )
        .all(owner, (page - 1) * 100)
        .map((row) => ({ ...row, item: JSON.parse(row.item) }));
    },
    vimeoActivity(owner, account) {
      const pending = "owner=? AND account=? AND status IN ('queued','working','cancelling')";
      const { remaining } = sql('SELECT count(*) AS remaining FROM vimeo_jobs WHERE ' + pending).get(owner, account);
      const current = remaining ? sql(`SELECT status,done,json_extract(item,'$.size') AS size,json_extract(item,'$.title') AS title
        FROM vimeo_jobs WHERE ${pending} ORDER BY (status='working') DESC,(done>0) DESC,rowid LIMIT 1`).get(owner, account) : null;
      return { remaining, current };
    },
    vimeoJobStates(owner, account, ids) {
      if (!ids.length) return [];
      return sql(`SELECT id,status,error FROM vimeo_jobs WHERE owner=? AND account=? AND id IN (${ids.map(() => '?').join(',')})`)
        .all(owner, account, ...ids);
    },
    vimeoEarlierJobs(owner, account, batch, page) {
      return sql(`SELECT id,status,error,json_extract(item,'$.title') AS title FROM vimeo_jobs j WHERE owner=? AND account=?
        AND status IN ('queued','working','cancelling','error') AND NOT EXISTS (SELECT 1 FROM vimeo_library l
          WHERE l.owner=j.owner AND l.batch=? AND l.source=j.source AND json_extract(l.item,'$.version')=j.version)
        ORDER BY j.rowid LIMIT 51 OFFSET ?`).all(owner, account, batch, (page - 1) * 50);
    },
    vimeoPending() {
      return (
        Boolean(
          sql(
            "SELECT 1 FROM vimeo_indexes i WHERE status='loading' AND until<=? AND NOT EXISTS(SELECT 1 FROM vimeo_cooldowns c WHERE c.account=i.account AND c.until>?) LIMIT 1"
          ).get(Date.now(), Date.now())
        ) ||
        Boolean(
          sql(
            "SELECT 1 FROM vimeo_jobs WHERE status IN ('queued','working','cancelling') AND nextAt<=? AND until<=? LIMIT 1"
          ).get(Date.now(), Date.now())
        )
      );
    },
    vimeoClaim() {
      const now = Date.now(),
        lease = randomUUID();
      const row =
        sql(`UPDATE vimeo_jobs SET status=CASE WHEN status='cancelling' THEN status ELSE 'working' END,lease=?,until=? WHERE id=(
        SELECT j.id FROM vimeo_jobs j WHERE j.status IN ('queued','working','cancelling') AND j.nextAt<=? AND j.until<=?
        AND (j.status='cancelling' OR NOT EXISTS(SELECT 1 FROM vimeo_cooldowns c WHERE c.account=j.account AND c.until>?))
        AND NOT EXISTS(SELECT 1 FROM vimeo_jobs a WHERE a.account=j.account AND a.until>? AND a.lease IS NOT NULL)
        ORDER BY j.rowid LIMIT 1) RETURNING *`).get(lease, now + 300000, now, now, now, now);
      return (
        row && {
          ...row,
          item: JSON.parse(row.item),
          bucket: JSON.parse(row.bucket),
          rights: JSON.parse(row.rights)
        }
      );
    },
    vimeoSavePart(owner, id, lease, data, done) {
      return transaction(() => {
        if (!owned(id, lease)) return false;
        sql('INSERT OR REPLACE INTO film_uploads VALUES(?,?,?)').run(owner, id, JSON.stringify(data));
        sql('UPDATE vimeo_jobs SET done=? WHERE id=? AND lease=?').run(done, id, lease);
        return true;
      });
    },
    vimeoFinishUpload(owner, id, lease, key) {
      if (!owned(id, lease)) return false;
      return Boolean(
        sql(
          "UPDATE film_uploads SET data=json_set(data,'$.complete',json('true')) WHERE owner=? AND draftId=? AND json_extract(data,'$.objectKey')=?"
        ).run(owner, id, key).changes
      );
    },
    vimeoRelease(id, lease, status, done, error = null, wait = 0) {
      return sql(
        'UPDATE vimeo_jobs SET lease=NULL,until=0,nextAt=?,status=?,done=?,error=? WHERE id=? AND lease=?'
      ).run(Date.now() + wait, status, done, error, id, lease).changes;
    },
    vimeoControl(owner, id, action) {
      if (action === 'retry')
        return sql(
          "UPDATE vimeo_jobs SET status='queued',nextAt=0,error=NULL WHERE id=? AND owner=? AND status='error'"
        ).run(id, owner).changes;
      if (action === 'cancel')
        return sql(
          "UPDATE vimeo_jobs SET status='cancelling',lease=NULL,nextAt=0 WHERE id=? AND owner=? AND status IN ('error','queued','working')"
        ).run(id, owner).changes;
    },
    vimeoDisconnect(owner) {
      sql('DELETE FROM vimeo_indexes WHERE owner=?').run(owner);
      sql(
        "UPDATE vimeo_jobs SET status='cancelling',lease=NULL,nextAt=0 WHERE owner=? AND status IN ('error','queued','working')"
      ).run(owner);
    },
    vimeoLeaseActive(id, lease) {
      return Boolean(owned(id, lease));
    }
  };
}
