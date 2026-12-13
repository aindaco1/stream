import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import test from 'node:test';
import { sumFilmStats } from '../src/analytics.js';
import { exampleSale, requestExamples } from '../src/cost-examples.js';
import { requestRates, requestCostCents, uploadWrites } from '../src/r2-requests.js';
import { sampleUsage, withSampleAudience } from './fixtures/dashboard-sample.js';
import { sampleGroupActivity, sampleViewing } from './fixtures/screening-progress.js';

test('R2 examples separate upload writes and metered views, rounding each allowance independently', () => {
  for (const [rate, included, cents] of [[requestRates.reads, 10_000_000, 36], [requestRates.writes, 1_000_000, 450]]) {
    assert.equal(requestCostCents(included, rate), 0);
    assert.equal(requestCostCents(included + 1, rate), cents);
    assert.equal(requestCostCents(included + 1_000_000, rate), cents);
    assert.equal(requestCostCents(included + 1_000_001, rate), 2 * cents);
  }
  assert.equal(uploadWrites(1e9), 122);
  const sample = sampleUsage([1e9], 50000 * 15 * 60);
  assert.deepEqual(sample, { bytes: 1e9, classA: 122, classB: 15_000_000 });
  const html = requestExamples();
  assert.match(html, /50,000<\/th>\s*<td><span>[^]*?15,000,000<\/span><\/td>\s*<td>\$1\.80</);
  assert.match(html, /122 writes <strong>\$0\.00/);
  assert.match(html, /33,333 views/);
});

test('sample retention and watch time account for partial previews', () => {
  const report = sampleViewing(10, 12, .8, 0);
  assert.deepEqual(report.bins, {0:10});
  assert.equal(report.complete, 8);
  assert.equal(report.seconds, 8 * 12 + 2 * 6);
});

test('sample sales, screenings and program rollups reconcile across dashboard refreshes', () => {
  const owner = 'Sample';
  const preview = new AsyncLocalStorage();
  const films = ['local-sample.mp4', 'local-samples/market-street.mp4', 'local-samples/undertow.mp4', 'local-samples/blue-hour.mp4']
    .map((objectKey, i) => ({objectKey, title:'Film ' + i, id:'f-' + i, revision:'cut', duration:[136,579,210,5520][i],
      prices:{rent:99 + i * 100, buy:i ? 899 : null}, previewSeconds:15, stats:sumFilmStats([])}));
  const programs = [3, 4].map(n => ({id:'p-' + n, title:'Program ' + n, members:films.slice(0,n).map(f => ({filmId:f.id})),
    previewSeconds:15, previewFilmId:films[0].id, prices:{rent:399, buy:1099}, stats:sumFilmStats([])}));
  const store = {
    dashboardFilms:() => films, programs:() => programs, programStats:() => programs,
    recentRevenue:() => ({rows:[]}), film:(_, id) => films.find(f => f.id === id)
  };
  const samples = new Map([...films, ...programs].map((t,i) =>
    [t.id, sampleGroupActivity(i, t.members ? films.slice(0,t.members.length) : [t])]));
  const groups = new Map([...samples].map(([id,s]) => [id, s.days]));
  const {monthSeconds} = withSampleAudience(store, owner, preview, groups);
  assert.ok(monthSeconds > 0);
  preview.run({enabled:true}, () => {
    const movies = store.dashboardFilms(owner);
    const shows = store.programs(owner);
    const summary = sumFilmStats([...movies, ...shows]);
    assert.deepEqual(sumFilmStats([...movies, ...store.programStats(owner)]), summary);
    assert.equal(sumFilmStats(movies).plays, summary.plays);
    assert.ok(summary.platformTips > 0 && summary.tipTaxFees > 0 && summary.filmTaxFees > 0);
    assert.equal(summary.reportedFees, summary.processingFees);
    assert.equal(summary.netRevenue, summary.revenue - summary.processingFees - summary.filmTaxFees);
    assert.equal(movies[0].stats.purchases, 0);
    const recent = store.recentRevenue(owner);
    assert.equal(new Set(recent.rows.map(r => r.day)).size, 30);
    for (const t of [...movies, ...shows]) {
      const {rentals, purchases, netRevenue, revenue} = t.stats;
      assert.equal(revenue, rentals * t.prices.rent + purchases * t.prices.buy);
      const net = (count, price) => count ? count * exampleSale(price, 0).net : 0;
      assert.equal(netRevenue, net(rentals, t.prices.rent) + net(purchases, t.prices.buy));
      const month = recent.rows.filter(r => r.filmId === t.id).reduce((sum,r) => sum + r.cents,0);
      assert.ok(month > 0 && month < revenue);
      const sample = samples.get(t.id).aggregate;
      const ids = t.members ? t.members.map(m => t.id + '/' + m.filmId) : [t.id];
      const reports = (kind, days) => ids.map(id => store.audienceReport(owner,id,t.revision,kind,days));
      const privateViews = reports('screener', 30);
      assert.equal(privateViews[0].starts, sample.starts);
      assert.equal(privateViews.reduce((sum,r) => sum + r.seconds, 0), sample.seconds);
      assert.deepEqual(privateViews.map(r => r.complete), sample.films.map(f => f.complete));
      assert.ok(reports('screener', 7)[0].starts < sample.starts);
      if (!t.members) {
        assert.equal(privateViews[0].visits, sample.visits);
        assert.equal(privateViews[0].admissions, sample.admissions);
      } else {
        assert.ok(store.programDownloads(owner,t.id,t.revision,30).get('') > 0);
        assert.ok(store.programStarts(owner,t.id,t.revision,'paid',90) <= t.lineupViews.plays);
      }
      const paid = reports('paid', 90);
      const stats = t.lineupViews ?? t.stats;
      assert.equal(paid.reduce((sum,r) => sum + r.starts, 0), stats.plays);
      assert.equal(paid.reduce((sum,r) => sum + r.seconds, 0), stats.watchSeconds);
      assert.equal(reports('preview',90).reduce((sum,r) => sum + r.starts, 0), stats.previews);
    }
    assert.equal(store.recentRevenue('Other').rows.length, 0);
  });
  preview.run({enabled:false}, () => {
    assert.deepEqual(sumFilmStats([...store.dashboardFilms(owner), ...store.programStats(owner)]), sumFilmStats([]));
    assert.deepEqual(store.recentRevenue(owner).rows, []);
  });
});
