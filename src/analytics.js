import { programFromRow } from './program-store.js';

const viewing = ['previews','plays','timedPlays','watchSeconds'];
const metrics = [...viewing, 'rentals', 'purchases', 'revenue', 'netRevenue', 'processingFees', 'reportedFees', 'paymentAdjustments',
  'filmTaxFees', 'tipTaxFees', 'pendingTaxFees', 'platformTips', 'taxCollected', 'estimatedOrders', 'transfersToReview'];

export function sumFilmStats(films) {
  return Object.fromEntries(metrics.map(key => [key, films.reduce((sum, film) => sum + film.stats[key], 0)]));
}

const standaloneFilms = 'SELECT id,owner,metadata FROM films WHERE id NOT IN (SELECT filmId FROM program_videos)';
const programs = 'SELECT id,owner,metadata FROM programs';
const allTitles = standaloneFilms + ' UNION ALL ' + programs;

// Tips are tax inclusive. Keep original order totals for reconciliation, but
// only attribute income once the fees are known and no adjustment is open.
const tip = 'o.tipAmount - COALESCE(o.tipCardFeeCents,0) - COALESCE(o.tipTaxCents,0) - (COALESCE(o.taxBasicFeeCents,0) - o.filmTaxFeeCents)';
const adjusted = "o.refundedAmount>0 OR o.revocationReason IS NOT NULL OR (o.disputeStatus IS NOT NULL AND o.disputeStatus NOT IN ('won','prevented','warning_closed'))";
const paid = 'o.intentId IS NOT NULL AND o.amount>0';
const confirmed = `${paid} AND o.tipAmount>0 AND o.cardProcessingCents IS NOT NULL AND o.taxBasicFeeCents IS NOT NULL AND NOT (${adjusted})`;
const income = `COALESCE(SUM(${tip}) FILTER (WHERE ${confirmed}),0)`;
export const platformSorts = ['income','netRevenue','revenue','plays','name'];
const platformMetrics = [...metrics, 'income', 'paidOrders', 'tippedOrders', 'excludedTips', 'tipCardFees'];
const platformStats = `${income} AS income,
    COUNT(*) FILTER (WHERE ${paid}) AS paidOrders,
    COUNT(*) FILTER (WHERE ${paid} AND o.tipAmount>0) AS tippedOrders,
    COUNT(*) FILTER (WHERE ${paid} AND o.tipAmount>0 AND NOT (${confirmed})) AS excludedTips,
    COALESCE(SUM(o.tipCardFeeCents),0) AS tipCardFees,`;

function filmStats(filter = '', { titles = allTitles, includeLineup = false, platform = false } = {}) {
  // 2.9% rounded to the nearest cent plus 30 cents. All inputs are nonnegative integer cents.
  const estimated = '((COALESCE(o.chargedTotalCents,o.amount + o.tipAmount) * 29 + 500) / 1000 + 30)';
  const views = viewing.map(key => {
    const counts = [`COALESCE(c.${key},0)`];
    if (includeLineup) counts.push(`COALESCE(pc.${key},0)`);
    if (titles !== standaloneFilms) counts.push(`COALESCE((SELECT SUM(ec.${key}) FROM program_videos v
      JOIN film_counts ec ON ec.filmId=v.filmId WHERE v.programId=f.id),0)`);
    return counts.join(' + ') + ' AS ' + key;
  });
  return `SELECT amounts.*, revenue - processingFees - filmTaxFees - paymentAdjustments AS netRevenue
    FROM (SELECT f.owner, f.id, json_extract(f.metadata, '$.title') AS title,
    ${views.join(', ')},
    COUNT(*) FILTER (WHERE o.kind='rent') AS rentals, COUNT(*) FILTER (WHERE o.kind='buy') AS purchases,
    ${platform ? platformStats : ''}
    COALESCE(SUM(o.amount),0) AS revenue, COALESCE(SUM(${tip}),0) AS platformTips,
    COALESCE(SUM(o.filmTaxFeeCents),0) AS filmTaxFees,
    COALESCE(SUM(o.taxBasicFeeCents - o.filmTaxFeeCents),0) AS tipTaxFees,
    COUNT(*) FILTER (WHERE o.paidAt IS NOT NULL AND o.taxBasicFeeCents IS NULL) AS pendingTaxFees,
    COALESCE(SUM(o.taxCents),0) AS taxCollected, COALESCE(SUM(o.filmCardFeeCents),0) AS reportedFees,
    COALESCE(SUM(COALESCE(o.filmCardFeeCents, ${estimated} - COALESCE(o.tipCardFeeCents,0))) FILTER (WHERE o.intentId IS NOT NULL),0) AS processingFees,
    COALESCE(SUM(MIN(o.amount,o.refundedAmount)),0) AS paymentAdjustments,
    COUNT(*) FILTER (WHERE o.intentId IS NOT NULL AND o.cardProcessingCents IS NULL) AS estimatedOrders,
    COUNT(*) FILTER (WHERE o.taxPolicy='marketplace-v1' AND COALESCE(o.transferId,'')!='no_proceeds' AND
      (${adjusted})) AS transfersToReview
    FROM (${titles}) f LEFT JOIN film_counts c ON c.filmId=f.id
    ${includeLineup ? 'LEFT JOIN program_lineup_counts pc ON pc.filmId=f.id' : ''}
    LEFT JOIN viewer_test_orders o ON o.filmId=f.id AND o.owner=f.owner AND o.paidAt IS NOT NULL
      AND (o.intentId IS NOT NULL OR (o.couponId IS NOT NULL AND o.amount=0))
    ${filter} GROUP BY f.id) amounts`;
}

export function analyticsReports(db, transaction, overdueFeeCount) {
  db.exec(`CREATE INDEX IF NOT EXISTS film_owner ON films(owner);
    CREATE INDEX IF NOT EXISTS settled_orders_by_film ON viewer_test_orders(filmId,owner) WHERE paidAt IS NOT NULL;
    CREATE INDEX IF NOT EXISTS settled_orders_by_owner_date ON viewer_test_orders(owner,paidAt) WHERE paidAt IS NOT NULL;
    CREATE INDEX IF NOT EXISTS settled_orders_by_date ON viewer_test_orders(paidAt) WHERE paidAt IS NOT NULL;
    DROP INDEX IF EXISTS sales_by_film;`);
  const totals = `COUNT(a.id) FILTER (WHERE a.id NOT LIKE 'p-%') AS films,
    COUNT(a.id) FILTER (WHERE a.id LIKE 'p-%') AS programs,
    ${platformMetrics.map(key => `COALESCE(SUM(a.${key}),0) AS ${key}`).join(', ')}`;
  function report(owner, page, sort, rowLimit) {
    const global = owner === null;
    const account = global ? null : db.prepare(`SELECT COALESCE(l.email,m.id) AS label FROM makers m
      LEFT JOIN login_addresses l ON l.owner=m.id AND l.audience='filmmaker' WHERE m.id=?`).get(owner);
    if (!global && !account) return null;
    const makers = db.prepare('SELECT COUNT(*) AS n FROM makers').get().n;
    const size = global ? makers : db.prepare(`SELECT COUNT(*) AS n FROM (${allTitles}) WHERE owner=?`).get(owner).n;
    const allowAll = size <= 250;
    const limit = rowLimit === 'all' && allowAll ? 'all' : ['50', '100'].includes(rowLimit) ? rowLimit : '25';
    const pageSize = limit === 'all' ? Math.max(1, size) : Number(limit);
    const pages = Math.max(1, Math.ceil(size / pageSize));
    page = Number.isSafeInteger(page) ? Math.max(1, Math.min(pages, page)) : 1;
    const offset = (page - 1) * pageSize;
    if (!platformSorts.includes(sort)) sort = 'income';
    const order = (sort === 'name' ? '' : sort + ' DESC, ') +
      (global ? 'label COLLATE NOCASE, name' : 'title COLLATE NOCASE, id');
    let rows, total;
    if (global) {
      // Rank the entire directory before paging. Window totals reuse the same
      // ledger scan and include accounts without a sale or a title.
      const keys = ['films', 'programs', ...platformMetrics];
      const sums = keys.map(key => `SUM(${key}) OVER () AS sum_${key}`).join(', ');
      rows = db.prepare(`WITH directory AS (
        SELECT m.id AS name, COALESCE(l.email,m.id) AS label, ${totals}
        FROM makers m LEFT JOIN login_addresses l ON l.owner=m.id AND l.audience='filmmaker'
        LEFT JOIN (${filmStats('', { platform:true })}) a ON a.owner=m.id GROUP BY m.id)
        SELECT *, ${sums} FROM directory ORDER BY ${order} LIMIT ? OFFSET ?`).all(pageSize, offset);
      total = Object.fromEntries(keys.map(key => [key, rows[0]?.['sum_' + key] ?? 0]));
      for (const row of rows) for (const key of keys) delete row['sum_' + key];
    } else {
      // Program plays also appear on each member title, but only once in totals.
      total = db.prepare(`SELECT ${totals} FROM (${filmStats('WHERE f.owner=?', { platform:true })}) a`).get(owner);
      rows = db.prepare(`SELECT * FROM (${filmStats('WHERE f.owner=?', { includeLineup:true, platform:true })})
        ORDER BY ${order} LIMIT ? OFFSET ?`).all(owner, pageSize, offset);
    }
    const through = Math.floor(Date.now() / 1000);
    const start = Math.floor(through / 86400) - 29;
    const days = db.prepare(`SELECT o.paidAt / 86400 AS day, SUM(o.amount) AS revenue, ${income} AS income
      FROM viewer_test_orders o JOIN (${allTitles}) f ON f.id=o.filmId AND f.owner=o.owner
      WHERE o.paidAt BETWEEN ? AND ? AND ${paid} ${global ? '' : 'AND o.owner=?'}
      GROUP BY day`).all(start * 86400, through, ...(global ? [] : [owner]));
    return { owner, label:account?.label, total, makers, rows, page, pages, sort, limit, size, allowAll, start, days,
      overdueFees:global ? overdueFeeCount() : 0 };
  }
  function programRows(owner, withDetails) {
    const details = withDetails ? ', p.metadata, p.version, p.revision, p.published, b.config, v.metadata AS publishedEdition' : '';
    const joins = withDetails ? `LEFT JOIN buckets b ON b.id=p.bucket_id AND b.owner=p.owner
      LEFT JOIN program_versions v ON p.published=1 AND v.programId=p.id AND v.revision=p.revision` : '';
    const rows = db.prepare(`SELECT a.*, ${viewing.map(k => `COALESCE(c.${k},0) AS lineup_${k}`).join(', ')}${details}
      FROM (${filmStats('WHERE f.owner=?', { titles: programs })}) a JOIN programs p ON p.id=a.id
      LEFT JOIN program_lineup_counts c ON c.filmId=p.id ${joins} ORDER BY p.rowid DESC`).all(owner);
    return rows.map(row => {
      const counts = {
        id: row.id, stats: Object.fromEntries(metrics.map(k => [k,row[k]])),
        lineupViews: Object.fromEntries(viewing.map(k => [k,row[k] + row['lineup_' + k]]))
      };
      if (!withDetails) return { ...counts, title: row.title };
      let publishedOffer;
      if (row.publishedEdition) {
        const { title, curator, prices, rentalHours, screenerWatermark, posterTemplate, previewId, previewSeconds, lineup } = JSON.parse(row.publishedEdition);
        publishedOffer = { title, curator, prices, rentalHours, screenerWatermark, posterTemplate, previewId, previewSeconds,
          lineup: lineup.map(({ id, role, title, revision }) => ({ id, role, title, revision })) };
      }
      return { ...programFromRow(row), publishedOffer, ...counts };
    });
  }
  return {
    recentRevenue(owner, now = Date.now()) {
      // The current UTC day so far and 29 complete days. Revenue is the
      // discounted title price, before fees and adjustments, just as above.
      const through = Math.floor(now / 1000);
      const start = Math.floor(through / 86400) - 29;
      const rows = db.prepare(`SELECT filmId, paidAt / 86400 AS day, SUM(amount) AS cents
        FROM viewer_test_orders WHERE owner=? AND paidAt BETWEEN ? AND ?
        AND intentId IS NOT NULL AND amount>0 GROUP BY filmId, day`).all(owner, start * 86400, through);
      return { start, rows };
    },
    programs(owner) { return programRows(owner, true); },
    programStats(owner) { return programRows(owner, false); },
    dashboardFilms(owner, listedFilmIds = [], { includeSubtitles = false } = {}) {
      const rows = db.prepare(`SELECT f.metadata, json_extract(b.config,'$.uploads') AS uploads, (p.published AND p.owner=f.owner) AS published,
        ${includeSubtitles ? `(SELECT json_group_array(json_object('id',s.id,'label',s.label,'language',s.language,'kind',s.kind) ORDER BY s.position,s.label,s.id)
          FROM film_subtitles s WHERE s.owner=f.owner AND s.filmId=f.id AND s.revision=f.metadata->>'$.revision')` : 'NULL'} AS subtitleTracks,
        ${metrics.map(key => 'a.' + key).join(', ')}
        FROM (${filmStats('WHERE f.owner=?', { titles: standaloneFilms })}) a JOIN films f ON a.id=f.id
        LEFT JOIN film_publication p ON p.filmId=f.id
        JOIN buckets b ON b.id=f.bucket_id AND b.owner=f.owner ORDER BY f.rowid DESC`).all(owner);
      return rows.map(({ metadata, uploads, published, subtitleTracks, ...stats }) => {
        const { id, title, revision, prices, previewSeconds, rentalHours, screenerWatermark, duration, info, thumbnail, unsupportedSubtitles, archived } = JSON.parse(metadata);
        return { id, title, revision, prices, previewSeconds, rentalHours, screenerWatermark, duration, info, thumbnail, unsupportedSubtitles, archived, uploads: Boolean(uploads),
          published: Boolean(published ?? listedFilmIds.includes(id)), ...(includeSubtitles && { subtitleTracks: JSON.parse(subtitleTracks) }), stats };
      });
    },
    platformReport(owner, page = 1, sort, limit) {
      return transaction(() => report(owner, page, sort, limit), true);
    }
  };
}
