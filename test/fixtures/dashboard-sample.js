// Only for disposable local libraries. Keep the sample ledger in memory and
// use Stream's normal queries for both the initial page and live updates.
import { DatabaseSync } from 'node:sqlite';
import { createSetupStore } from '../../src/setup-store-core.js';
import { addAudience, emptyAudience } from '../../src/audience.js';
import { standardCardFee, standardTaxFee } from '../../src/checkout-tips.js';
import { exampleSale } from '../../src/cost-examples.js';
import { exampleReadsPerMinute, uploadWrites } from '../../src/r2-requests.js';
import { sampleViewing } from './screening-progress.js';

const dayMs = 86400000;
// Share of program viewers starting this film, completion rate, download rate.
const profiles = new Map([
  ['local-sample.mp4', [.42, .69, .27]],
  ['local-samples/market-street.mp4', [.94, .75, .72]],
  ['local-samples/undertow.mp4', [.78, .87, .95]],
  ['local-samples/blue-hour.mp4', [.98, .45, .56]]
]);

export function sampleUsage(sizes, seconds) {
  return {
    bytes: sizes.reduce((sum, size) => sum + size, 0),
    classA: sizes.reduce((sum, size) => sum + uploadWrites(size), 0),
    classB: Math.ceil(seconds * exampleReadsPerMinute / 60)
  };
}

export function sampleSales(db, owner, tips = [0, 10, 0, 5, 0, 15, 0]) {
  const sale = db.prepare(`INSERT INTO viewer_test_orders
    (orderId, tokenHash, intentId, owner, filmId, title, revision, createdAt, paidAt, kind,
     account, scope, platform, origin, taxPolicy, amount, tipPercent, tipAmount, taxCents, tipTaxCents,
     chargedTotalCents, stripeFeeCents, tipCardFeeCents, taxBasicFeeCents, filmTaxFeeCents)
    VALUES (?,?,?,?,?,?,?,?,?,?,'sample','sample','sample','local','marketplace-v1',?,?,?,?,?,?,?,?,?,?)`);
  let serial = 0;
  return (title, kind, count, paidAt) => {
    for (let i = 0; i < count; i++) {
      const id = 'sample-' + owner + '-' + ++serial;
      const percent = tips[serial % tips.length];
      const s = exampleSale(title.prices[kind], percent);
      const card = standardCardFee(s.charged);
      sale.run(id, id, id, owner, title.id, title.title, title.revision, paidAt, paidAt, kind,
        s.price, percent, s.tip, s.tax + s.tipTax, s.tipTax, s.charged, card,
        card - s.processing, standardTaxFee(s.charged), s.taxFee);
    }
  };
}

export function withSampleAudience(store, owner, preview, groups = new Map()) {
  const original = { ...store };
  const films = store.dashboardFilms(owner);
  const programs = store.programs(owner);
  const profile = new Map(films.map(f => [f.id, profiles.get(store.film(owner, f.id).objectKey)]));
  if (films.length !== profiles.size || [...profile.values()].some(v => !v) ||
      programs.length !== 2 || programs.some(p => p.published || p.revision || p.members.length < 2 ||
        p.members.some(m => !profile.has(m.filmId)))) return;

  const db = new DatabaseSync(':memory:');
  const reports = createSetupStore(db, Buffer.alloc(32), 'test', fn => fn());
  const sell = sampleSales(db, owner);
  const put = db.prepare('INSERT INTO audience_daily VALUES(?,?,?,?,?,?)');
  const start = db.prepare('INSERT INTO audience_program_daily VALUES(?,?,?,?,?,?)');
  const download = db.prepare('INSERT INTO program_downloads VALUES(?,?,?,?,?,?)');
  const editions = new Map();
  db.prepare("INSERT INTO buckets VALUES('local',?,'{}',X'')").run(owner);
  for (const f of films) {
    db.prepare("INSERT INTO films VALUES(?,?,'local',?)").run(f.id, owner, JSON.stringify(f));
  }
  for (const p of programs) {
    const lineup = p.members.map(m => films.find(f => f.id === m.filmId));
    const revision = 'sample-' + lineup.length + '-films';
    editions.set(p.id, { ...p, revision, lineup, previewId: p.previewFilmId ?? lineup[0].id });
    db.prepare('INSERT INTO programs(id,owner,metadata,revision) VALUES(?,?,?,?)')
      .run(p.id, owner, JSON.stringify(p), revision);
  }
  const titles = [...films, ...editions.values()];
  const now = new Date();
  const today = Math.floor(now.getTime() / dayMs);
  const dayOf = age => new Date((today - age) * dayMs).toISOString().slice(0, 10);
  let monthSeconds = 0;
  function record(id, revision, kind, age, report) {
    put.run(owner, id, revision, kind, dayOf(age), JSON.stringify(report));
    // Each paid program play is also in its film's totals. Private plays
    // appear only on the specific link's title.
    if (age < now.getUTCDate() && (kind === 'open' || !id.includes('/'))) monthSeconds += report.seconds;
  }
  for (const t of titles) {
    const days = groups.get(t.id);
    if (!days) continue;
    db.prepare(`INSERT INTO screening_links(id,owner,film,revision,label,deadline,individual,restricted)
      VALUES(?,?,?,?,'Sample',?,0,0)`).run(t.id, owner, t.id, t.revision, now.getTime() + dayMs);
    for (const {age, visits, admissions, reports} of days) {
      db.prepare("INSERT INTO screening_link_daily(link,day,film,visits,admissions) VALUES(?,?,'',?,?)")
        .run(t.id, dayOf(age), visits, admissions);
      for (const {id, report} of reports) record(t.lineup ? t.id + '/' + id : id, t.revision, 'open', age, report);
    }
  }
  for (let age = 0; age < 90; age++) {
    const day = dayOf(age);
    const activity = new Map(films.map(f => [f.id, {}]));
    for (const [i, t] of titles.entries()) {
      const seed = age * 17 + i * 41;
      const base = 2 + (seed * 7 + age * age) % 13 + (age % 7 === 2 ? 7 : 0);
      const rent = t.prices.rent ? base : 0;
      const buy = t.prices.buy ? 1 + Math.floor(base * (.2 + i * .045)) : 0;
      sell(t, 'rent', rent, (today - age) * 86400);
      sell(t, 'buy', buy, (today - age) * 86400);
      const sessions = { rent: Math.round(rent * 1.05), buy: Math.round(buy * .8),
        preview: t.previewSeconds ? 3 * base + seed % 19 : 0 };
      for (const [kind, count] of Object.entries(sessions)) {
        if (!count) continue;
        const previewing = kind === 'preview';
        if (t.lineup) start.run(owner, t.id, t.revision, kind, day, count);
        for (const [j, f] of (t.lineup ?? [t]).entries()) {
          if (t.lineup && previewing && f.id !== t.previewId) continue;
          const [reach, hold, demand] = profile.get(f.id);
          const n = t.lineup && !previewing ? Math.round(count * reach) : count;
          if (!n) continue;
          const data = sampleViewing(n, previewing ? t.previewSeconds : f.duration, previewing ? .82 : hold, seed + j);
          addAudience(activity.get(f.id)[kind] ??= emptyAudience(), data);
          if (!t.lineup) continue;
          record(t.id + '/' + f.id, t.revision, kind, age, data);
          if (kind === 'buy') {
            const served = Math.round(buy * demand * (.54 + .04 * ((age + j) % 7)));
            if (served) download.run(owner, t.id, t.revision, day, f.id, served);
          }
        }
      }
      const zip = Math.floor(buy * .35);
      if (t.lineup && zip) download.run(owner, t.id, t.revision, day, '', zip);
    }
    for (const f of films) {
      for (const [kind, data] of Object.entries(activity.get(f.id))) record(f.id, f.revision, kind, age, data);
    }
  }
  // All 90 days are in the ledger. Roll up the very same plays for lifetime stats.
  for (const [table, titles, key] of [
    ['film_counts', films, 'title = ?'], ['program_lineup_counts', programs, "title LIKE ? || '/%'"]
  ]) {
    const count = db.prepare(`INSERT INTO ${table}(filmId,previews,plays,timedPlays,watchSeconds)
      SELECT ?, sum(iif(kind='preview',n,0)), sum(iif(kind='preview',0,n)), sum(iif(kind='preview',0,n)),
        sum(iif(kind='preview',0,seconds)) FROM (
        SELECT kind,total->>'starts' AS n,total->>'seconds' AS seconds FROM audience_daily
        WHERE ${key} AND kind IN ('preview','rent','buy'))`);
    for (const t of titles) count.run(t.id, t.id);
  }
  const summary = new Map([...reports.dashboardFilms(owner), ...reports.programStats(owner)].map(t => [t.id, t]));
  const recent = reports.recentRevenue(owner);
  const enabled = maker => maker === owner && preview.getStore()?.enabled;
  store.screeningLinks = (maker, id) => {
    const links = original.screeningLinks(maker, id);
    return maker === owner && preview.getStore()?.enabled === false
      ? links.filter(link => link.label !== 'Festival jury · Sample data') : links;
  };
  for (const name of ['dashboardFilms', 'programs', 'programStats']) {
    store[name] = (maker, ...args) => {
      const rows = original[name](maker, ...args);
      const ctx = preview.getStore();
      if (maker === owner && ctx) ctx.available = true;
      if (!enabled(maker)) return rows;
      return rows.map(t => {
        const sample = summary.get(t.id);
        if (!sample) return t;
        const result = { ...t, stats: sample.stats };
        if (sample.lineupViews) Object.assign(result, { lineupViews: sample.lineupViews, revision: editions.get(t.id).revision });
        return result;
      });
    };
  }
  store.recentRevenue = (maker, ...args) => enabled(maker) ? recent : original.recentRevenue(maker, ...args);
  for (const name of ['audienceReport', 'programStarts', 'programDownloads']) {
    store[name] = (maker, id, ...args) => enabled(maker) && summary.has(id.split('/')[0])
      ? reports[name](maker, id, ...args) : original[name](maker, id, ...args);
  }
  for (const name of ['screeningProgramVersions', 'publishedProgramVersions']) {
    store[name] = (maker, id) => enabled(maker) && editions.has(id) ? [editions.get(id)] : original[name](maker, id);
  }
  store.screeningProgramVersion = (maker, id, rev) => enabled(maker) && editions.get(id)?.revision === rev
    ? editions.get(id) : original.screeningProgramVersion(maker, id, rev);
  store.programVersion = (id, rev) => enabled(owner) && editions.get(id)?.revision === rev
    ? editions.get(id) : original.programVersion(id, rev);
  return { monthSeconds };
}
