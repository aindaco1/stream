import { createHash } from 'node:crypto';
import { escapeHtml as h } from './film-embed.js';

const dayMs = 86400000;
const dayKey = (time) => new Date(time).toISOString().slice(0, 10);
const empty = () => ({
  visits: 0,
  admissions: 0,
  starts: 0,
  seconds: 0,
  complete: 0,
  stalls: 0,
  failed: 0,
  startup: 0,
  bins: {}
});
function add(total, value) {
  for (const key of ['visits', 'admissions', 'starts', 'seconds', 'complete', 'stalls', 'failed', 'startup'])
    total[key] += value[key] || 0;
  for (const [i, count] of Object.entries(value.bins)) total.bins[i] = (total.bins[i] || 0) + count;
}
function metrics(v) {
  return {
    starts: Number(v.startup !== null),
    seconds: v.seconds,
    complete: Number(v.covered >= 0.9 * v.duration),
    stalls: v.stalls,
    failed: Number(v.failed),
    startup: v.startup || 0,
    bins: Object.fromEntries(v.bins.map((i) => [i, 1]))
  };
}
export function audienceStore(db, transaction) {
  db.exec(`CREATE TABLE IF NOT EXISTS audience_samples(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,id TEXT,recipient TEXT,report TEXT,
    PRIMARY KEY(owner,title,rev,kind,id));
    CREATE INDEX IF NOT EXISTS audience_days ON audience_samples(day,owner,title,rev,kind);
    CREATE TABLE IF NOT EXISTS audience_program_sessions(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,id TEXT,PRIMARY KEY(owner,title,rev,kind,id));
    CREATE INDEX IF NOT EXISTS program_session_age ON audience_program_sessions(day);
    CREATE TABLE IF NOT EXISTS audience_program_daily(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,n INTEGER,PRIMARY KEY(owner,title,rev,kind,day));
    CREATE TABLE IF NOT EXISTS audience_daily(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,total TEXT,PRIMARY KEY(owner,title,rev,kind,day));`);
  const sql = (s) => db.prepare(s);
  function funnel(owner, title, rev, day) {
    return sql(
      'SELECT visits,admissions FROM screening_funnel WHERE owner=? AND film=? AND revision=? AND day=?'
    ).get(owner, title, rev, day);
  }
  function archive() {
    const cutoff = dayKey(Date.now() - 7 * dayMs);
    sql(
      'INSERT OR REPLACE INTO audience_program_daily SELECT owner,title,rev,kind,day,COUNT(*) FROM audience_program_sessions WHERE day<? GROUP BY owner,title,rev,kind,day'
    ).run(cutoff);
    sql('DELETE FROM audience_program_sessions WHERE day<?').run(cutoff);
    const groups = sql(
      'SELECT DISTINCT owner,title,rev,kind,day FROM audience_samples WHERE day<? LIMIT 8'
    ).all(dayKey(Date.now() - 7 * dayMs));
    for (const { owner, title, rev, kind, day } of groups) {
      const args = [owner, title, rev, kind, day];
      const rows = sql(
        'SELECT recipient,report FROM audience_samples WHERE owner=? AND title=? AND rev=? AND kind=? AND day=?'
      ).all(...args);
      if (kind !== 'screener' || new Set(rows.map((r) => r.recipient).filter(Boolean)).size >= 10) {
        const total = empty();
        if (kind === 'screener') Object.assign(total, funnel(owner, title, rev, day));
        for (const row of rows) add(total, metrics(JSON.parse(row.report)));
        sql('INSERT OR REPLACE INTO audience_daily VALUES(?,?,?,?,?,?)').run(...args, JSON.stringify(total));
      }
      sql('DELETE FROM audience_samples WHERE owner=? AND title=? AND rev=? AND kind=? AND day=?').run(
        ...args
      );
    }
  }
  return {
    recordProgramStart(owner, title, rev, kind, id) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(id)) return;
      sql('INSERT OR IGNORE INTO audience_program_sessions VALUES(?,?,?,?,?,?)').run(
        owner,
        title,
        rev,
        kind,
        dayKey(Date.now()),
        createHash('sha256').update(id).digest('hex')
      );
    },
    programStarts(owner, title, rev, kind, days) {
      const where = ' WHERE owner=? AND title=? AND rev=? AND kind=? AND day>=?';
      const args = [owner, title, rev, kind, dayKey(Date.now() - (days - 1) * dayMs)];
      return (
        sql('SELECT count(*) AS n FROM audience_program_sessions' + where).get(...args).n +
        sql('SELECT coalesce(sum(n),0) AS n FROM audience_program_daily' + where).get(...args).n
      );
    },
    audienceRevisions(owner, title) {
      const rows = sql(
        'SELECT rev,max(day) AS last FROM (SELECT rev,day FROM audience_samples WHERE owner=? AND title=? UNION ALL SELECT rev,day FROM audience_daily WHERE owner=? AND title=?) GROUP BY rev ORDER BY last DESC'
      ).all(owner, title, owner, title);
      return rows.map((row) => row.rev);
    },
    audienceCleanupDue() {
      return Boolean(
        sql('SELECT 1 FROM audience_samples WHERE day<? LIMIT 1').get(dayKey(Date.now() - 7 * dayMs))
      );
    },
    pruneAudience() {
      transaction(archive);
    },
    recordAudience(owner, title, rev, kind, id, raw, recipient = null) {
      if (
        !['preview', 'rent', 'buy', 'screener'].includes(kind) ||
        !/^[a-zA-Z0-9_-]{16,80}$/.test(id) ||
        typeof raw !== 'string' ||
        raw.length > 10000
      )
        return false;
      let v;
      try {
        v = JSON.parse(raw);
      } catch {
        return false;
      }
      const integer = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
      if (
        !v ||
        !integer(v.seq, 1e7) ||
        !integer(v.duration, 14401) ||
        !v.duration ||
        !integer(v.covered, v.duration) ||
        !integer(v.seconds, 86400) ||
        !integer(v.stalls, 1e5) ||
        !(v.startup === null || integer(v.startup, 86400000)) ||
        typeof v.failed !== 'boolean' ||
        !Array.isArray(v.bins) ||
        v.bins.length > 961 ||
        !v.bins.every((b) => integer(b, Math.ceil(v.duration / 15) - 1))
      )
        return false;
      const report = {
        seq: v.seq,
        duration: v.duration,
        covered: v.covered,
        seconds: v.seconds,
        stalls: v.stalls,
        startup: v.startup,
        failed: v.failed,
        bins: [...new Set(v.bins)]
      };
      return transaction(() => {
        return Boolean(
          sql(`INSERT INTO audience_samples VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,title,rev,kind,id)
          DO UPDATE SET report=excluded.report WHERE json_extract(excluded.report,'$.seq')>json_extract(audience_samples.report,'$.seq')`).run(
            owner,
            title,
            rev,
            kind,
            dayKey(Date.now()),
            createHash('sha256').update(id).digest('hex'),
            recipient,
            JSON.stringify(report)
          ).changes
        );
      });
    },
    audienceReport(owner, title, rev, kind, days) {
      if (![7, 30, 90].includes(days)) days = 30;
      return transaction(() => {
        archive();
        const args = [owner, title, rev, kind, dayKey(Date.now() - (days - 1) * dayMs)];
        const where = 'owner=? AND title=? AND rev=? AND kind=? AND day>=?';
        const result = empty();
        for (const row of sql('SELECT total FROM audience_daily WHERE ' + where).all(...args))
          add(result, JSON.parse(row.total));
        const rows = sql('SELECT day,recipient,report FROM audience_samples WHERE ' + where).all(...args);
        const cohorts = new Map();
        for (const row of rows) {
          if (!cohorts.has(row.day)) cohorts.set(row.day, new Set());
          if (row.recipient) cohorts.get(row.day).add(row.recipient);
        }
        if (kind === 'screener')
          for (const [day, recipients] of cohorts) {
            if (day >= dayKey(Date.now()) || recipients.size < 10) continue;
            const counts = funnel(owner, title, rev, day);
            result.visits += counts?.visits || 0;
            result.admissions += counts?.admissions || 0;
          }
        for (const row of rows)
          if (kind !== 'screener' || (row.day < dayKey(Date.now()) && cohorts.get(row.day).size >= 10))
            add(result, metrics(JSON.parse(row.report)));
        return result;
      });
    }
  };
}
export function audiencePage(store, owner, film, params) {
  const kind = ['preview', 'rent', 'buy', 'screener'].includes(params.get('kind'))
    ? params.get('kind')
    : 'screener';
  const days = [7, 30, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const revisions = [...new Set([film.revision, ...store.audienceRevisions(owner, film.id)].filter(Boolean))];
  const revision = revisions.includes(params.get('revision')) ? params.get('revision') : film.revision;
  const r = store.audienceReport(owner, film.id, revision, kind, days);
  const options = (list, current) =>
    list
      .map(
        ([k, v]) =>
          '<option value="' + k + '"' + (k === current ? ' selected' : '') + '>' + h(v) + '</option>'
      )
      .join('');
  const duration =
    revision === film.revision
      ? kind === 'preview'
        ? film.previewSeconds
        : film.duration
      : 15 * (1 + Math.max(-1, ...Object.keys(r.bins).map(Number)));
  let drop = 0,
    dropTime = 0;
  const bars = Array.from({ length: r.starts ? Math.ceil(duration / 15) : 0 }, (_, i) => {
    const sec = i * 15,
      pct = Math.round((100 * (r.bins[i] || 0)) / r.starts);
    const change = ((r.bins[i - 1] || 0) - (r.bins[i] || 0)) / r.starts;
    if (i && change > drop) {
      drop = change;
      dropTime = sec;
    }
    const time = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    if (revision !== film.revision) return '<tr><th>' + time + '</th><td>' + pct + '%</td></tr>';
    return (
      '<tr><th><a href="?scene=' +
      sec +
      '&amp;rev=' +
      encodeURIComponent(film.revision) +
      '">' +
      Math.floor(sec / 60) +
      ':' +
      String(sec % 60).padStart(2, '0') +
      '</a></th><td><meter min="0" max="100" value="' +
      pct +
      '"></meter> ' +
      pct +
      '%</td></tr>'
    );
  }).join('');
  return (
    '<a href="/setup/dashboard">Dashboard</a><h1>Audience · ' +
    h(film.title) +
    '</h1><form method="get"><label>Screening type <select name="kind">' +
    options(
      [
        ['screener', 'Private screenings'],
        ['preview', 'Previews'],
        ['rent', 'Rentals'],
        ['buy', 'Purchases']
      ],
      kind
    ) +
    '</select></label><label>Period <select name="days">' +
    options(
      [7, 30, 90].map((d) => [d, d + ' days']),
      days
    ) +
    '</select></label><label>Film revision <select name="revision">' +
    options(
      revisions.map((rev) => [rev, rev === film.revision ? 'Current cut' : rev.slice(0, 12)]),
      revision
    ) +
    '</select></label><button>Show report</button></form>' +
    (kind === 'screener'
      ? '<p>Private results appear for completed UTC days with at least ten verified recipients per cut.</p>'
      : '') +
    (kind === 'screener' && r.starts
      ? '<p>' +
        r.visits +
        ' new-browser link visits · ' +
        r.admissions +
        ' admitted screenings on reportable days.</p>'
      : '') +
    '<p>' +
    r.starts +
    ' measured starts · ' +
    Math.round(r.seconds / 60) +
    ' minutes watched · ' +
    r.complete +
    ' watched at least 90%.</p><p>' +
    r.failed +
    ' reported failures · ' +
    r.stalls +
    ' buffering events' +
    (r.starts ? ' · Average startup ' + (r.startup / 1000 / r.starts).toFixed(1) + ' seconds' : '') +
    '.</p>' +
    (bars
      ? '<h2>Audience retention</h2>' +
        (drop
          ? '<p>Largest drop: ' +
            Math.round(drop * 100) +
            ' percentage points at ' +
            Math.floor(dropTime / 60) +
            ':' +
            String(dropTime % 60).padStart(2, '0') +
            '.</p>'
          : '') +
        '<table><tr><th>Time in film</th><th>Share of starts reaching this interval</th></tr>' +
        bars +
        '</table>'
      : '<p>Audience detail is unavailable for this selection.</p>')
  );
}

export function programAudiencePage(store, owner, program, params) {
  const edition = program.revision && store.programVersion(program.id, program.revision);
  const kind = ['preview', 'rent', 'buy'].includes(params.get('kind')) ? params.get('kind') : 'rent';
  const days = [7, 30, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const heading = '<a href="/setup/dashboard">Dashboard</a><h1>Audience · ' + h(program.title) + '</h1>';
  if (!edition) return heading + '<p>Publish an edition to begin measuring program screenings.</p>';
  const options = (items, current) =>
    items
      .map(
        ([value, label]) =>
          '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + label + '</option>'
      )
      .join('');
  const form =
    '<form method="get"><label>Screening type <select name="kind">' +
    options(
      [
        ['preview', 'Preview'],
        ['rent', 'Rental'],
        ['buy', 'Purchase']
      ],
      kind
    ) +
    '</select></label><label>Period <select name="days">' +
    options(
      [7, 30, 90].map((n) => [n, n + ' days']),
      days
    ) +
    '</select></label><button>Show report</button></form>';
  const members = edition.lineup
    .map((member) => {
      const r = store.audienceReport(owner, program.id + '/' + member.id, program.revision, kind, days);
      return (
        '<tr><th>' +
        h(member.title) +
        '</th><td>' +
        r.starts +
        '</td><td>' +
        Math.round(r.seconds / 60) +
        '</td><td>' +
        r.complete +
        '</td></tr>'
      );
    })
    .join('');
  return (
    heading +
    form +
    '<p>' +
    store.programStarts(owner, program.id, program.revision, kind, days) +
    ' measured program screenings for this edition. Moving between titles counts once.</p><table><tr><th>Title</th><th>Starts</th><th>Minutes watched</th><th>Watched 90%</th></tr>' +
    members +
    '</table>'
  );
}
