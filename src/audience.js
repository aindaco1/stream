import { barChart } from './dashboard-chart.js';
import { createHash } from 'node:crypto';
import { escapeHtml as h } from './film-embed.js';

const dayMs = 86400000;
const dayKey = (time) => new Date(time).toISOString().slice(0, 10);
const sampleCutoff = () => dayKey(Date.now() - 7 * dayMs);
function audienceWindow(owner, title, rev, kind, days) {
  const kinds = kind === 'paid' ? ['rent', 'buy'] : kind === 'screener' ? ['screener', 'open'] : [kind];
  return {
    where: ' WHERE owner=? AND title=? AND rev=? AND kind IN (' + kinds.map(() => '?').join(',') + ') AND day>=?',
    args: [owner, title, rev, ...kinds, dayKey(Date.now() - (days - 1) * dayMs)]
  };
}
export const emptyAudience = () => ({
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
export function addAudience(total, value) {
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
export function audienceStore(db, transaction, recordSharedProgress) {
  db.exec(`CREATE TABLE IF NOT EXISTS audience_samples(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,id TEXT,recipient TEXT,report TEXT,
    PRIMARY KEY(owner,title,rev,kind,id));
    CREATE INDEX IF NOT EXISTS audience_days ON audience_samples(day,owner,title,rev,kind);
    CREATE INDEX IF NOT EXISTS audience_open_session ON audience_samples(id) WHERE kind='open';
    CREATE TABLE IF NOT EXISTS audience_program_sessions(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,id TEXT,PRIMARY KEY(owner,title,rev,kind,id));
    CREATE INDEX IF NOT EXISTS program_session_age ON audience_program_sessions(day);
    CREATE TABLE IF NOT EXISTS audience_program_daily(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,n INTEGER,PRIMARY KEY(owner,title,rev,kind,day));
    CREATE TABLE IF NOT EXISTS program_downloads(owner TEXT,title TEXT,rev TEXT,day TEXT,member TEXT,n INTEGER,
      PRIMARY KEY(owner,title,rev,day,member));
    CREATE TABLE IF NOT EXISTS audience_daily(owner TEXT,title TEXT,rev TEXT,kind TEXT,day TEXT,total TEXT,PRIMARY KEY(owner,title,rev,kind,day));`);
  const sql = (s) => db.prepare(s);
  // On shared links a pause can outlast the seven-day samples. Keep only the
  // counters already credited to this admission, never its timeline.
  function recordOpen(owner, title, rev, session, {link, device, film, revision}, report) {
    const browser = createHash('sha256').update(device).digest('hex');
    const row = sql(`SELECT v.duration,d.counted FROM screening_versions v JOIN screening_links l ON l.owner=v.owner
      JOIN screening_devices d ON d.link=l.id AND d.device=? AND d.session=? AND d.admittedUntil>?
      WHERE l.id=? AND l.owner=? AND l.film=? AND l.revision=? AND l.restricted=0 AND l.state='active' AND l.deadline>?
      AND v.film=? AND v.revision=?`).get(browser, session, Date.now(), link, owner, title.split('/')[0], rev, Date.now(), film, revision);
    if (!row?.duration || Math.abs(report.duration - Math.ceil(row.duration)) > 1) return false;
    // Use the pinned cut for the same completion threshold in both reports.
    report.duration = Math.ceil(row.duration);
    report.covered = Math.min(report.duration, report.covered);
    const counted = JSON.parse(row.counted || '{}');
    const last = counted[film];
    if (last && (report.seq <= last.seq || report.seconds < last.seconds || report.covered < last.covered ||
        report.startup === null)) return false;
    if (report.startup === null) return !report.seconds && !report.covered;
    const first = !row.counted;
    const seconds = report.seconds - (last?.seconds ?? 0);
    const threshold = report.duration * .9;
    const complete = report.covered >= threshold && (last?.covered ?? 0) < threshold;
    if (first || seconds || complete)
      sql(`INSERT INTO screening_link_daily(link,day,film,starts,seconds,complete) VALUES(?,?,?,?,?,?)
        ON CONFLICT(link,day,film) DO UPDATE SET starts=starts+excluded.starts,
          seconds=seconds+excluded.seconds,complete=complete+excluded.complete`)
        .run(link, dayKey(Date.now()), film, Number(first), seconds, Number(complete));
    const day = last?.day ?? dayKey(Date.now());
    counted[film] = {day, seq:report.seq, seconds:report.seconds, covered:report.covered};
    sql('UPDATE screening_devices SET counted=? WHERE link=? AND device=?').run(JSON.stringify(counted), link, browser);
    // Once this start has rolled into daily totals, credit only the difference.
    if (day < sampleCutoff() && sql(`UPDATE audience_daily SET total=json_set(total,
        '$.seconds',json_extract(total,'$.seconds')+?, '$.complete',json_extract(total,'$.complete')+?)
        WHERE owner=? AND title=? AND rev=? AND kind='open' AND day=?`)
      .run(seconds, Number(complete), owner, title, rev, day).changes) return 'archived';
    return true;
  }
  function funnel(owner, title, rev, day) {
    return sql(
      'SELECT visits,admissions FROM screening_funnel WHERE owner=? AND film=? AND revision=? AND day=?'
    ).get(owner, title, rev, day);
  }
  function archive() {
    const cutoff = sampleCutoff();
    sql(
      'INSERT OR REPLACE INTO audience_program_daily SELECT owner,title,rev,kind,day,COUNT(*) FROM audience_program_sessions WHERE day<? GROUP BY owner,title,rev,kind,day'
    ).run(cutoff);
    sql('DELETE FROM audience_program_sessions WHERE day<?').run(cutoff);
    const groups = sql(
      'SELECT DISTINCT owner,title,rev,kind,day FROM audience_samples WHERE day<? LIMIT 8'
    ).all(cutoff);
    for (const { owner, title, rev, kind, day } of groups) {
      const args = [owner, title, rev, kind, day];
      const rows = sql(
        'SELECT recipient,report FROM audience_samples WHERE owner=? AND title=? AND rev=? AND kind=? AND day=?'
      ).all(...args);
      if (kind !== 'screener' || new Set(rows.map((r) => r.recipient).filter(Boolean)).size >= 10) {
        const total = emptyAudience();
        if (kind === 'screener') Object.assign(total, funnel(owner, title, rev, day));
        for (const row of rows) addAudience(total, metrics(JSON.parse(row.report)));
        sql('INSERT OR REPLACE INTO audience_daily VALUES(?,?,?,?,?,?)').run(...args, JSON.stringify(total));
      }
      sql('DELETE FROM audience_samples WHERE owner=? AND title=? AND rev=? AND kind=? AND day=?').run(
        ...args
      );
    }
  }
  return {
    // An empty member is a whole-program ZIP. Never attribute it to each film.
    recordProgramDownload(owner, title, rev, member = '') {
      sql(`INSERT INTO program_downloads VALUES(?,?,?,?,?,1)
        ON CONFLICT(owner,title,rev,day,member) DO UPDATE SET n=n+1`)
        .run(owner, title, rev, dayKey(Date.now()), member);
    },
    programDownloads(owner, title, rev, days) {
      const rows = sql(`SELECT member,sum(n) AS n FROM program_downloads
        WHERE owner=? AND title=? AND rev=? AND day>=? GROUP BY member`)
        .all(owner, title, rev, dayKey(Date.now() - (days - 1) * dayMs));
      return new Map(rows.map(row => [row.member, row.n]));
    },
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
      const {where, args} = audienceWindow(owner, title, rev, kind, days);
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
        sql('SELECT 1 FROM audience_samples WHERE day<? LIMIT 1').get(sampleCutoff())
      );
    },
    pruneAudience() {
      transaction(archive);
    },
    recordAudience(owner, title, rev, kind, id, raw, recipient = null, screening) {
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
        const session = createHash('sha256').update(id).digest('hex');
        // Only the screening server can supply link context. A missing email
        // alone never reclassifies older or invited playback as open.
        if (kind === 'screener' && screening && !recipient) {
          const accepted = recordOpen(owner, title, rev, id, screening, report);
          if (accepted !== true) return accepted === 'archived';
          kind = 'open';
        }
        const accepted = Boolean(
          sql(`INSERT INTO audience_samples VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,title,rev,kind,id)
          DO UPDATE SET report=excluded.report WHERE json_extract(excluded.report,'$.seq')>json_extract(audience_samples.report,'$.seq')`).run(
            owner,
            title,
            rev,
            kind,
            dayKey(Date.now()),
            session,
            recipient,
            JSON.stringify(report)
          ).changes
        );
        if (accepted && kind === 'screener' && screening) recordSharedProgress(screening, id, report);
        return accepted;
      });
    },
    audienceReport(owner, title, rev, kind, days) {
      if (![7, 30, 90].includes(days)) days = 30;
      return transaction(() => {
        archive();
        const {where, args} = audienceWindow(owner, title, rev, kind, days);
        const result = emptyAudience();
        const open = emptyAudience();
        for (const row of sql('SELECT kind,total FROM audience_daily' + where).all(...args))
          addAudience(row.kind === 'open' ? open : result, JSON.parse(row.total));
        const rows = sql('SELECT kind,day,recipient,report FROM audience_samples' + where).all(...args);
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
          if (row.kind !== 'screener' || (row.day < dayKey(Date.now()) && cohorts.get(row.day).size >= 10))
            addAudience(row.kind === 'open' ? open : result, metrics(JSON.parse(row.report)));
        if (kind === 'screener') {
          const counts = sql(`SELECT sum(d.visits) visits,sum(d.admissions) admissions
            FROM screening_link_daily d JOIN screening_links l ON l.id=d.link
            WHERE l.owner=? AND l.film=? AND l.revision=? AND d.day>=? AND d.film=''`)
            .get(owner, title, rev, dayKey(Date.now() - (days - 1) * dayMs));
          open.visits = counts.visits ?? 0;
          open.admissions = counts.admissions ?? 0;
          addAudience(result, open);
          // A small group can see totals without revealing a single viewer's timeline.
          if (open.starts && open.starts < 10) result.bins = {};
        }
        return result;
      });
    }
  };
}
const screeningKinds = [['screener','Private screenings'], ['preview','Previews'], ['rent','Rentals'], ['buy','Purchases']];
const programKinds = [['paid', 'Rentals and purchases'], ...screeningKinds];

function reportFilters(id, params, fallback, kinds = screeningKinds) {
  const kind = kinds.find(([value]) => value === params.get('kind'))?.[0] ?? fallback;
  const days = [7, 30, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const select = (label, name, items, current) => `<label>${label}<select name="${name}">${items.map(([value, text]) =>
    `<option value="${h(value)}"${value === current ? ' selected' : ''}>${h(text)}</option>`).join('')}</select></label>`;
  function form(label, versions, revision, member) {
    return `<header class="section-head"><h3>Audience</h3>
      ${versions.length === 1 ? `<span class="hint">${h(versions[0][1])}</span>` : ''}</header>
    <form class="filter-row" method="get" action="/setup/dashboard#${h(id)}">
      <input type="hidden" name="film" value="${h(id)}"><input type="hidden" name="tab" value="analytics">
      ${member ? `<input type="hidden" name="member" value="${h(member.id)}">` : ''}
      ${select('Screening type', 'kind', kinds, kind)}
      ${select('Period', 'days', [7,30,90].map(n => [n,n+' days']), days)}
      ${versions.length > 1 ? select(label, 'revision', versions, revision) : ''}
      <button class="secondary">Show report</button></form>`;
  }
  return {kind, days, form};
}

function completion({starts, complete}) {
  if (!starts || complete > starts) return complete;
  const pct = Math.round(100 * complete / starts);
  return `<span class="completion">${complete} <small>${pct}%</small>
    <progress aria-label="Share watching at least 90%" value="${complete}" max="${starts}"></progress></span>`;
}

const metric = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
function viewingMetrics(r) {
  return metric('Measured starts', r.starts) + metric('Minutes watched', Math.round(r.seconds / 60))
    + metric('Watched at least 90%', completion(r));
}

function clock(seconds) {
  const minutes = Math.floor(seconds / 60);
  const pad = n => String(n).padStart(2, '0');
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes) + ':' + pad(seconds % 60);
}

function retentionChart(r, duration, scene) {
  if (!r.starts || !duration || !Object.keys(r.bins).length) return '';
  let largest = 0, selected = 0;
  const interval = 15;
  const end = clock(Math.round(duration));
  const preview = scene
    ? `<input type="hidden" name="rev" value="${h(scene.revision)}"><button class="secondary">Preview scene</button>`
    : '';
  const action = scene ? ` method="get" action="/setup/audience/${encodeURIComponent(scene.id)}"` : '';
  const points = Array.from({ length: Math.ceil(duration / interval) }, (_, i) => {
    const count = r.bins[i] || 0;
    const drop = (r.bins[i - 1] || 0) - count;
    if (drop > largest) { largest = drop; selected = i; }
    const percent = Math.round(100 * count / r.starts);
    const time = duration <= interval ? '0:00–' + end : clock(i * interval);
    return { height: Math.min(100, percent), value: time + ' · ' + percent + '%' };
  });
  if (points.length === 1) {
    return `<form class="retention-chart inline-actions"${action}>
      <h4>Audience retention <span>${points[0].value} of starts</span></h4>
      <input type="hidden" name="scene" value="0">${preview}
    </form>`;
  }
  const readout = `<select name="scene" aria-label="Time in film and share of starts">${points.map(({value}, i) =>
    `<option value="${i * interval}"${i === selected ? ' selected' : ''}>${value}</option>`).join('')}</select>`;
  const chart = barChart({ label:'Audience retention by time in film', points, selected, interval, duration,
    start:'0:00', end, readout });
  return `<form class="retention-chart section-stack"${action}>
    <h4>Audience retention <span>Share of starts</span></h4>
    <div class="retention-grid">
      <div class="retention-scale" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
      ${chart}
    </div>
    ${largest || scene ? `<div class="section-head">
      ${largest ? `<p class="hint">Largest drop of <strong>${Math.round(largest * 100 / r.starts)} percentage points</strong> at ${clock(selected * interval)}.</p>` : ''}
      ${preview}
    </div>` : ''}
  </form>`;
}

function viewingReport(r, duration, scene, showAdmissions) {
  return `${r.starts || r.failed || r.stalls || r.seconds || r.visits || r.admissions ? `<dl class="metric-strip">
      ${viewingMetrics(r)}
      ${showAdmissions ? metric('Link visits from new browsers', r.visits) + metric('Screenings granted', r.admissions) : ''}</dl>
      <section class="playback-quality"><h4>Playback quality</h4><dl class="fact-grid">${metric('Reported failures', r.failed)}${metric('Buffering events', r.stalls)}${metric('Average startup', r.starts ? (r.startup / 1000 / r.starts).toFixed(1) + ' sec' : '—')}</dl></section>` :
      '<p class="empty-panel">No viewing data to show with these filters.</p>'}
    ${retentionChart(r, duration, scene)}`;
}

const screeningHint = '<p class="hint">Links without a guest list count right away. Retention needs at least 10 starts. For email invitations, we include each title after the UTC day ends if at least 10 invited guests watched it that day.</p>';

export function audiencePage(store, owner, film, params) {
  const {kind, days, form} = reportFilters(film.id, params, 'screener');
  const revisions = [...new Set([film.revision, ...store.audienceRevisions(owner, film.id)].filter(Boolean))];
  if (!revisions.length) return '<section class="section-stack"><h3>Audience</h3><p class="empty-panel">There\'s no cut of this film to report on yet.</p></section>';
  const revision = revisions.includes(params.get('revision')) ? params.get('revision') : revisions[0];
  const r = store.audienceReport(owner, film.id, revision, kind, days);
  const cuts = revisions.map(rev => [rev, rev === film.revision ? 'Current cut' : rev.slice(0,12)]);
  const duration =
    revision === film.revision
      ? kind === 'preview'
        ? film.previewSeconds
        : film.duration
      : 15 * (1 + Math.max(-1, ...Object.keys(r.bins).map(Number)));
  return `<section class="section-stack audience-report">
    ${form('Film revision', cuts, revision)}
    ${kind === 'screener' ? screeningHint : ''}
    ${viewingReport(r, duration, revision === film.revision ? film : null, kind === 'screener')}
  </section>`;
}

const number = new Intl.NumberFormat('en-US');

// The bars compare counts with the leading title. Completion uses each title’s own starts.
function titleRanking(rows, link) {
  rows.sort((a, b) => b.count - a.count);
  const peak = rows[0]?.count;
  const labels = rows[0]?.report ? ['Starts', 'Avg. watch', 'Minutes watched', 'Watched ≥90%'] : ['Downloads'];
  const compact = [labels[0], 'Avg. watch', 'Total min', 'Saw 90%+'];
  return `<table class="title-ranking" aria-label="${labels[0]} by title">
    <thead><tr><th scope="col">Title</th>${labels.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(({member, count, report}) => {
      const title = h(member.title);
      const cells = [`<span class="rank-count">${peak && count !== null ? `<progress aria-hidden="true" max="${peak}" value="${count}"></progress>` : ''}
        <strong>${count === null ? '—' : number.format(count)}</strong></span>`];
      if (report) cells.push(count ? clock(Math.round(report.seconds / count)) : '—',
        count === null ? '—' : number.format(Math.round(report.seconds / 60)), count ? completion(report) : '—');
      return `<tr><th scope="row"><a href="${h(link(member))}">${title}</a></th>
        ${cells.map((value, i) => `<td data-label="${compact[i]}">${value}</td>`).join('')}</tr>`;
    }).join('')}</tbody>
  </table>`;
}

export function programAudiencePage(store, owner, program, params) {
  const privateVersions = store.screeningProgramVersions(owner, program.id);
  const {kind, days, form} = reportFilters(program.id, params, privateVersions.length || !program.published ? 'screener' : 'paid', programKinds);
  const privateReport = kind === 'screener';
  const versions = privateReport ? privateVersions : store.publishedProgramVersions(owner, program.id);
  const revision = (versions.find(v => v.revision === params.get('revision')) || versions[0])?.revision;
  const edition = revision && (privateReport ? store.screeningProgramVersion(owner,program.id,revision) : store.programVersion(program.id,revision));
  const lineup = kind === 'preview' ? edition?.lineup.filter(m => m.id === edition.previewId) : edition?.lineup;
  const selected = lineup?.find(member => member.id === params.get('member'));
  const reportFor = member => store.audienceReport(owner,program.id+'/'+member.id,revision,kind,days);
  function reportUrl(member, type = kind, rev = revision) {
    const query = new URLSearchParams({film:program.id, tab:'analytics', kind:type, days:String(days), revision:rev});
    if (member) query.set('member', member.id);
    return '/setup/dashboard?' + query + '#' + program.id;
  }
  const lineups = versions.map(v => {
    const label = versions.length > 1 ? v.title + ' · ' + v.revision.slice(0,12)
      : edition && v.title === program.title ? edition.lineup.length + ' titles' : v.title;
    return [v.revision, label];
  });
  let results;
  if (!edition) results = `<p class="empty-panel">${privateReport ? 'Create a screening link to see how people watch this lineup.' : 'Publish the program to see how people watch it.'}</p>`;
  else if (selected) {
    const report = reportFor(selected);
    const film = store.film(owner, selected.id);
    const current = film?.revision === selected.revision;
    const duration = kind === 'preview' ? edition.previewSeconds : selected.duration ?? (current ? film.duration : undefined);
    results = `<section class="section-stack"><a href="${h(reportUrl())}">All titles</a>
      <h4>${h(selected.title)}</h4>${viewingReport(report, duration ?? 15 * (1 + Math.max(-1, ...Object.keys(report.bins).map(Number))), current ? film : null, false)}</section>`;
  } else {
    const rows = lineup.map(member => {
      const report = reportFor(member);
      const count = privateReport && !report.starts && !report.failed ? null : report.starts;
      return {member, count, report};
    });
    const screenings = privateReport ? null : store.programStarts(owner,program.id,revision,kind,days);
    const heading = kind === 'preview' ? 'Preview' : rows.some(row => row.count) ? 'Most watched' : 'Viewing by title';
    results = `<div class="section-head">
      <h4 data-field-help="We rank films by how often people started them. One screening can include several films. We average watch time per start. The last column shows how many plays reached 90% of the film and what share that is. Select a film to see retention and playback quality.">${heading}</h4>
      ${screenings !== null ? `<span class="hint">${number.format(screenings)} program ${screenings === 1 ? 'screening' : 'screenings'}</span>` : ''}
    </div>${titleRanking(rows, reportUrl)}`;
  }
  if (!selected) {
    const paidRev = privateReport ? program.revision : revision;
    const paid = privateReport ? paidRev && store.programVersion(program.id, paidRev) : edition;
    if (paid?.prices?.buy != null) {
      const downloads = store.programDownloads(owner,program.id,paidRev,days);
      const rows = paid.lineup.map(member => ({member, count:downloads.get(member.id) || 0}));
      const zip = downloads.get('') || 0;
      results += `<section class="section-stack download-report">
        <div class="section-head">
          <h4 data-field-help="We count each time we send the whole file to a buyer, including repeat downloads. A ZIP counts once for the program. It doesn\'t add a download to each film.">Downloads</h4>
          <span class="hint">Purchases · ${privateReport ? 'Latest edition' : 'Selected edition'} · Last ${days} days</span>
        </div>
        ${rows.some(row => row.count) ? titleRanking(rows, member => reportUrl(member, 'buy', paidRev))
          : '<p class="hint">No individual downloads recorded in this period.</p>'}
        <p class="hint">Full program ZIPs <strong>${number.format(zip)}</strong></p>
      </section>`;
    }
  }
  return `<section class="section-stack audience-report">${form(privateReport ? 'Saved lineup' : 'Published edition', lineups, revision, selected)}${privateReport && edition ? screeningHint : ''}${results}</section>`;
}
