import { createHash, randomUUID } from 'node:crypto';
import { posterChoice } from './film-embed.js';
import { filmPrices, maxPreviewSeconds, previewSeconds, rentalHours } from './prices.js';

export const isProgramId = id => typeof id === 'string' && /^p-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id);
const filmId = /^f-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

function invalid(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

export function validRights(rights) {
  return (
    typeof rights?.version === 'string' &&
    Boolean(rights.version.trim()) &&
    typeof rights.statement === 'string' &&
    Boolean(rights.statement.trim()) &&
    Number.isFinite(Date.parse(rights.acceptedAt)) &&
    Date.parse(rights.acceptedAt) <= Date.now()
  );
}

export function programFromRow(row) {
  return {
    ...JSON.parse(row.metadata),
    id: row.id, owner: row.owner, version: row.version, revision: row.revision,
    published: Boolean(row.published), bucket: row.config && JSON.parse(row.config)
  };
}

export function programStore(db, transaction, filmFor) {
  db.exec(`CREATE TABLE IF NOT EXISTS programs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, metadata TEXT NOT NULL, bucket_id TEXT,
      version INTEGER NOT NULL DEFAULT 1, revision TEXT, published INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS programs_owner ON programs(owner);
    CREATE TABLE IF NOT EXISTS program_versions (
      programId TEXT NOT NULL, revision TEXT NOT NULL, metadata TEXT NOT NULL, PRIMARY KEY(programId,revision)
    );`);
  const query = q => db.prepare(q);
  // Earlier program uploads were stored as private films with no offers or preview.
  // Classify them once. A standalone sale, publication or main-title credit takes precedence.
  transaction(() => {
    if (query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='program_videos'").get()) return;
    db.exec(`CREATE TABLE program_videos (filmId TEXT PRIMARY KEY, programId TEXT NOT NULL, retired INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX program_videos_by_program ON program_videos(programId);
      INSERT INTO program_videos(filmId,programId,retired)
      WITH uses(filmId,programId,role,current) AS (
        SELECT m.value->>'$.filmId',p.id,m.value->>'$.role',1 FROM programs p,json_each(p.metadata,'$.members') m
        UNION ALL
        SELECT m.value->>'$.id',v.programId,m.value->>'$.role',0 FROM program_versions v,json_each(v.metadata,'$.lineup') m
        UNION ALL
        SELECT draft->>'$.id',draft->>'$.programTarget.id',draft->>'$.programTarget.role',1 FROM makers
          WHERE json_type(draft,'$.programTarget')='object'
      )
      SELECT f.id,MIN(u.programId),1-MAX(u.current) FROM uses u JOIN films f ON f.id=u.filmId
        JOIN programs p ON p.id=u.programId AND p.owner=f.owner
        WHERE json_type(f.metadata,'$.prices.rent')='null' AND json_type(f.metadata,'$.prices.buy')='null'
          AND f.metadata->>'$.previewSeconds'=0
          AND NOT EXISTS (SELECT 1 FROM film_publication WHERE filmId=f.id)
          AND NOT EXISTS (SELECT 1 FROM viewer_test_orders WHERE filmId=f.id)
          AND NOT EXISTS (SELECT 1 FROM connected_test_orders WHERE filmId=f.id)
        GROUP BY f.id HAVING COUNT(DISTINCT u.programId)=1 AND MIN(u.role IN ('opening','closing'))=1`);
  });
  function program(owner, id) {
    const row = query(`SELECT p.*,b.config FROM programs p LEFT JOIN buckets b ON b.id=p.bucket_id AND b.owner=p.owner
      WHERE p.owner=? AND p.id=?`).get(owner, id);
    return row && programFromRow(row);
  }
  function programVersion(id, revision) {
    const saved = query('SELECT metadata FROM program_versions WHERE programId=? AND revision=?').get(id, revision);
    return saved && JSON.parse(saved.metadata);
  }
  function archivedMember(owner, members) {
    return query(`SELECT f.metadata->>'$.title' AS title FROM films f JOIN json_each(?) m ON f.id=m.value->>'$.filmId'
      WHERE f.owner=? AND f.metadata->>'$.archived'=1 LIMIT 1`).get(JSON.stringify(members), owner);
  }
  function unpublish(owner, id, unavailableTitle = null, archive = false) {
    const changed = query(
      `UPDATE programs SET published=0,version=version+1,
        metadata=CASE WHEN ? THEN json_set(metadata,'$.archived',json('true'))
          WHEN ? IS NULL THEN metadata ELSE json_set(metadata,'$.unavailableTitle',?) END
        WHERE owner=? AND id=? AND (published=1 OR ?)`
    ).run(Number(archive), unavailableTitle, unavailableTitle, owner, id, Number(archive)).changes;
    if (changed)
      query(
        "UPDATE viewer_test_orders SET withdrawalState='requested' WHERE owner=? AND filmId=? AND status='pending' AND withdrawalState IS NULL"
      ).run(owner, id);
    return Boolean(changed);
  }
  return {
    program,
    programVersion,
    publishedProgramVersions(owner, id) {
      return query(`SELECT v.revision,v.metadata->>'$.title' AS title
        FROM program_versions v JOIN programs p ON p.id=v.programId
        WHERE p.owner=? AND p.id=? ORDER BY v.revision=p.revision DESC,v.rowid DESC`).all(owner,id);
    },
    archivedMember,
    programLibrary(owner, id) {
      return query(`SELECT f.metadata,v.programId FROM films f LEFT JOIN program_videos v ON v.filmId=f.id
        WHERE f.owner=? AND (v.filmId IS NULL OR (v.programId=? AND v.retired=0))
        AND (? IS NOT NULL OR f.metadata->>'$.archived' IS NOT 1) ORDER BY f.rowid DESC`)
        .all(owner,id,id).map(({metadata,programId}) => {
          const {id,title,duration,info,thumbnail,revision,unsupportedSubtitles} = JSON.parse(metadata);
          return {id,title,duration,info,thumbnail,programId,revision,unsupportedSubtitles};
        });
    },
    programExtras(owner) {
      return query(`SELECT f.metadata,v.programId FROM program_videos v JOIN films f ON f.id=v.filmId
        WHERE f.owner=? AND v.retired=0 ORDER BY f.rowid DESC`).all(owner).map(({ metadata, programId }) => {
        const { id, title, duration, info, thumbnail, revision, unsupportedSubtitles } = JSON.parse(metadata);
        return { id, title, duration, info, thumbnail, revision, unsupportedSubtitles, programId };
      });
    },
    programFilmDetails(owner, ids) {
      const rows =
        query(`SELECT id, json_extract(metadata,'$.info') AS info, json_extract(metadata,'$.thumbnail') AS thumbnail
        FROM films WHERE owner=? AND id IN (SELECT value FROM json_each(?))`).all(owner, JSON.stringify(ids));
      return new Map(
        rows.map(row => [
          row.id,
          { info: row.info ? JSON.parse(row.info) : undefined, thumbnail: row.thumbnail || undefined }
        ])
      );
    },
    programOwner(id) {
      return query('SELECT owner FROM programs WHERE id=?').get(id)?.owner;
    },
    publishedProgramIds() {
      return query('SELECT id FROM programs WHERE published=1 ORDER BY rowid')
        .all()
        .map(p => p.id);
    },
    createProgram(owner) {
      const id = 'p-' + randomUUID();
      const data = {
        title: '',
        members: [],
        previewFilmId: null,
        previewSeconds: 10,
        prices: { rent: 99, buy: null },
        rentalHours: 48,
        rights: null
      };
      const inserted = query(
        'INSERT INTO programs(id, owner, bucket_id, metadata) SELECT ?,id,bucket_id,? FROM makers WHERE id=?'
      ).run(id, JSON.stringify(data), owner).changes;
      if (!inserted) throw invalid('Filmmaker workspace unavailable.', 404);
      return program(owner, id);
    },
    saveProgram(owner, id, data, expectedVersion) {
      return transaction(() => {
        const current = program(owner, id);
        if (!current) throw invalid('Program unavailable.', 404);
        if (current.archived) throw invalid('Restore this program before editing it.', 409);
        if (current.version !== expectedVersion) throw invalid('This program changed. Reload it before saving.', 409);
        if (
          typeof data?.title !== 'string' ||
          data.title.trim().length > 160 ||
          /[\u0000-\u001f\u007f]/u.test(data.title) ||
          !Array.isArray(data.members) ||
          data.members.length > 128
        )
          throw invalid('Check the program title and lineup.');
        const members = data.members.map(m => {
          const member = {filmId:m?.filmId, role:m?.role};
          if (m?.title !== undefined) {
            if (member.role === 'film' || typeof m.title !== 'string' || m.title.length > 160 || /[\u0000-\u001f\u007f]/u.test(m.title))
              throw invalid('Enter a program video title up to 160 characters.');
            if (m.title.trim()) member.title = m.title.trim();
          }
          return member;
        });
        if (new Set(members.map(m => m.filmId)).size !== members.length) throw invalid('Choose each title once.');
        for (const [i, m] of members.entries()) {
          const film = filmId.test(m.filmId) && filmFor(owner, m.filmId);
          if (film?.archived && !current.members.some(item => item.filmId === m.filmId))
            throw invalid('Restore this film before adding it to the lineup.');
          if (!film || (film.programId && (film.programId !== id || film.retired || m.role === 'film')))
            throw invalid('Choose a film from your own library.');
          if (!(
            m.role === 'film' ||
            (m.role === 'opening' && i === 0) ||
            (m.role === 'closing' && i === members.length - 1)
          ))
            throw invalid('Check the opening and closing positions.');
        }
        const previewFilmId = data.previewFilmId || null;
        if (previewFilmId && !members.some(m => m.filmId === previewFilmId))
          throw invalid('Choose the preview from the lineup.');
        const prices = filmPrices(data.prices),
          hours = rentalHours(data.rentalHours),
          seconds = previewSeconds(data.previewSeconds);
        if (!prices || hours === null || seconds === null)
          throw invalid('Check the program prices, rental duration, and preview length.');
        const sourceId = previewFilmId ?? members.find(member => member.role === 'film')?.filmId;
        const limit = maxPreviewSeconds(sourceId ? filmFor(owner, sourceId).duration : undefined);
        if (seconds > limit) throw invalid(`Choose a preview of up to ${limit} seconds for the selected video.`);
        if (data.screenerWatermark !== undefined && typeof data.screenerWatermark !== 'boolean')
          throw invalid('Choose On or Off for the rental screener watermark.');
        if (data.rights && !validRights(data.rights)) throw invalid('Confirm your program distribution rights.');
        const curator = data.curator ?? current.curator ?? '';
        if (typeof curator !== 'string' || curator.length > 160 || /[\u0000-\u001f\u007f]/u.test(curator))
          throw invalid('Enter a curator credit of up to 160 characters on one line.');
        const updated = {
          ...(curator.trim() && {curator:curator.trim()}),
          ...((data.posterTemplate ?? current.posterTemplate) && {posterTemplate:posterChoice(data.posterTemplate ?? current.posterTemplate)}),
          title: data.title.trim(),
          members,
          previewFilmId,
          previewSeconds: seconds,
          prices,
          rentalHours: hours,
          screenerWatermark: data.screenerWatermark ?? (current.screenerWatermark === true),
          rights: data.rights || null
        };
        if (current.thumbnail) updated.thumbnail = current.thumbnail;
        if (current.unavailableTitle) updated.unavailableTitle = current.unavailableTitle;
        // Keep old source records for immutable editions, but retire removed uploads from this editor.
        const retained = new Set(members.map(m => m.filmId));
        for (const previous of current.members) {
          if (previous.role !== 'film' && !retained.has(previous.filmId))
            query('UPDATE program_videos SET retired=1 WHERE programId=? AND filmId=?').run(id, previous.filmId);
        }
        query(`UPDATE programs SET metadata=?, bucket_id=COALESCE(bucket_id,(SELECT bucket_id FROM makers WHERE id=?)),
          version=version+1 WHERE id=? AND owner=?`).run(JSON.stringify(updated), owner, id, owner);
        return program(owner, id);
      });
    },
    commitProgramPublication(owner, id, version, snapshot) {
      return transaction(() => {
        const p = program(owner, id);
        if (p?.version !== version) throw invalid('This program changed. Reload it before publishing.', 409);
        if (p.archived) throw invalid('Restore this program before publishing it.', 409);
        const archived = archivedMember(owner, p.members);
        if (archived) throw invalid('Restore or remove “' + archived.title + '” before publishing this program.');
        const metadata = JSON.stringify(snapshot);
        const revision = createHash('sha256').update(metadata).digest('base64url');
        query('INSERT OR IGNORE INTO program_versions VALUES(?,?,?)').run(id, revision, metadata);
        query("UPDATE programs SET revision=?, published=1,version=version+1,metadata=json_remove(metadata,'$.unavailableTitle') WHERE id=? AND owner=?").run(
          revision,
          id,
          owner
        );
        return revision;
      });
    },
    unpublishProgram(owner, id, { archive = false, version } = {}) {
      return transaction(() => {
        if (version !== undefined && program(owner, id)?.version !== version) return false;
        return unpublish(owner, id, null, archive);
      });
    },
    pauseProgramsForSource(owner, {bucket, objectKey, spec}) {
      return transaction(() => {
        // Inspect only the selling edition. A read of a retired cut cannot close a replacement offer.
        const affected = query(`SELECT p.id, m.value ->> '$.title' AS title FROM programs p
          JOIN program_versions v ON v.programId=p.id AND v.revision=p.revision, json_each(v.metadata,'$.lineup') m
          WHERE p.owner=? AND p.published=1 AND m.value ->> '$.revision'=? AND m.value ->> '$.source.objectKey'=?
          AND m.value ->> '$.source.bucket.accountId'=? AND m.value ->> '$.source.bucket.bucket'=?
          AND coalesce(m.value ->> '$.source.bucket.jurisdiction','default')=?`)
          .all(owner, spec.revision, objectKey, bucket.accountId, bucket.bucket, bucket.jurisdiction || 'default');
        for (const {id,title} of affected) unpublish(owner, id, title);
      });
    },
    // The caller holds the same write transaction used to withdraw standalone sales.
    withdrawProgramsContaining(owner, filmId) {
      const programs =
        query(`SELECT p.id FROM programs p JOIN program_versions v ON v.programId=p.id AND v.revision=p.revision
        WHERE p.owner=? AND p.published=1 AND EXISTS (SELECT 1 FROM json_each(v.metadata,'$.lineup') m WHERE json_extract(m.value,'$.id')=?)`).all(
          owner,
          filmId
        );
      for (const p of programs) unpublish(owner, p.id);
    },
    previousProgramRevision(id) {
      return query(
        'SELECT revision FROM viewer_test_orders WHERE filmId=? AND sessionId IS NOT NULL ORDER BY createdAt DESC LIMIT 1'
      ).get(id)?.revision;
    },
    programOrderExists(id, revision) {
      return Boolean(
        query('SELECT 1 FROM viewer_test_orders WHERE filmId=? AND revision=? LIMIT 1').get(id, revision)
      );
    },
    setProgramPosition(orderId, memberId, seconds) {
      return (
        query(`UPDATE viewer_test_orders SET positionMember=?, position=? WHERE orderId=? AND status='paid'
        AND (kind='buy' OR paidAt+rentalHours*3600>unixepoch())
        AND EXISTS(SELECT 1 FROM program_versions v,json_each(v.metadata,'$.lineup') m WHERE v.programId=viewer_test_orders.filmId
        AND v.revision=viewer_test_orders.revision AND json_extract(m.value,'$.id')=? AND ? BETWEEN 0 AND json_extract(m.value,'$.duration'))`).run(
          memberId,
          seconds,
          orderId,
          memberId,
          seconds
        ).changes === 1
      );
    }
  };
}
