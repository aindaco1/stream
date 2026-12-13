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

// Start from the selected films. A filmmaker dashboard and a single directory
// page should only read the settled ledger entries for the films being shown.
function filmStats(filter = '', { titles = allTitles, includeLineup = false } = {}) {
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
    COALESCE(SUM(o.amount),0) AS revenue, COALESCE(SUM(o.tipAmount - COALESCE(o.tipTaxCents,0) - (COALESCE(o.taxBasicFeeCents,0) - o.filmTaxFeeCents)),0) AS platformTips,
    COALESCE(SUM(o.filmTaxFeeCents),0) AS filmTaxFees,
    COALESCE(SUM(o.taxBasicFeeCents - o.filmTaxFeeCents),0) AS tipTaxFees,
    COUNT(*) FILTER (WHERE o.paidAt IS NOT NULL AND o.taxBasicFeeCents IS NULL) AS pendingTaxFees,
    COALESCE(SUM(o.taxCents),0) AS taxCollected, COALESCE(SUM(o.cardProcessingCents),0) AS reportedFees,
    COALESCE(SUM(COALESCE(o.cardProcessingCents, ${estimated})) FILTER (WHERE o.intentId IS NOT NULL),0) AS processingFees,
    COALESCE(SUM(MIN(o.amount,o.refundedAmount)),0) AS paymentAdjustments,
    COUNT(*) FILTER (WHERE o.intentId IS NOT NULL AND o.cardProcessingCents IS NULL) AS estimatedOrders,
    COUNT(*) FILTER (WHERE o.taxPolicy='marketplace-v1' AND COALESCE(o.transferId,'')!='no_proceeds' AND
      (o.refundedAmount>0 OR o.revocationReason IS NOT NULL OR o.disputeStatus NOT IN ('won','prevented','warning_closed'))) AS transfersToReview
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
    DROP INDEX IF EXISTS sales_by_film;`);
  const totals = metrics.map(key => 'COALESCE(SUM(a.' + key + '),0) AS ' + key).join(', ');
  const byOwner = filmStats('WHERE f.owner=?');
  const pageSize = 25;
  function report(owner, page) {
    if (owner !== null && !db.prepare('SELECT 1 FROM makers WHERE id=?').get(owner)) return null;
    const global = owner === null;
    const args = global ? [] : [owner];
    const total = db.prepare(`SELECT COUNT(*) FILTER (WHERE a.id NOT LIKE 'p-%') AS films, COUNT(*) FILTER (WHERE a.id LIKE 'p-%') AS programs, ${totals} FROM (${global ? filmStats() : byOwner}) a`).get(...args);
    const makers = db.prepare('SELECT COUNT(*) AS n FROM makers').get().n;
    const pages = Math.max(1, Math.ceil((global ? makers : total.films + total.programs) / pageSize));
    page = Number.isSafeInteger(page) ? Math.max(1, Math.min(pages, page)) : 1;
    const offset = (page - 1) * pageSize;
    const rows = global
      ? db.prepare(`WITH roster AS (SELECT id FROM makers ORDER BY id LIMIT ? OFFSET ?),
          stats AS (${filmStats('WHERE f.owner IN (SELECT id FROM roster)')})
          SELECT m.id AS name, COUNT(a.id) FILTER (WHERE a.id NOT LIKE 'p-%') AS films, COUNT(a.id) FILTER (WHERE a.id LIKE 'p-%') AS programs, ${totals}
          FROM roster m LEFT JOIN stats a ON a.owner=m.id GROUP BY m.id ORDER BY m.id`).all(pageSize, offset)
      : db.prepare(`SELECT * FROM (${filmStats('WHERE f.owner=?', { includeLineup: true })}) ORDER BY title COLLATE NOCASE,id LIMIT ? OFFSET ?`).all(owner, pageSize, offset);
    return { owner, total, makers, rows, page, pages, overdueFees:global ? overdueFeeCount() : 0 };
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
    platformReport(owner, page = 1) {
      return transaction(() => report(owner, page), true);
    }
  };
}
