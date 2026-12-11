import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createSetup } from '../src/setup.js';
import { makeServer } from '../src/server.js';
import { createPublicFilms } from '../src/public-films.js';
import { createFileSource, createR2Source } from '../src/source.js';
import { openFilm } from '../src/media.js';
import { vimeoRunner } from '../src/vimeo-import.js';
import { cloudflareReport, periodEstimate, storageEstimate } from '../src/storage-billing.js';
import { filmUploadBucket } from './fixtures/film-upload-r2.js';

const sourceFile = new URL('../public/market-street-excerpt.mp4', import.meta.url);
const bucket = {
  accountId: 'a'.repeat(32),
  bucket: 'library',
  jurisdiction: 'default',
  accessKeyId: 'b'.repeat(32),
  secretAccessKey: 'c'.repeat(64),
  uploads: true
};
const rights = {
  version: 'film-distribution-v2',
  statement: 'I own this film.',
  acceptedAt: new Date().toISOString()
};
async function fixture(t, extra = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'screening-library-'));
  const setup = await createSetup({ env: {}, directory, ...extra });
  const store = setup.store,
    owner = 'Filmmaker';
  const cookieId = store.signIn(store.invite(owner));
  const session = store.session(cookieId);
  store.saveBucket(owner, bucket);
  async function listen(server) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + server.address().port;
  }
  const workspace = await makeServer(null, { setup });
  const origin = await listen(workspace);
  t.after(async () => {
    await new Promise((r) => workspace.close(r));
    await rm(directory, { recursive: true, force: true });
  });
  return { setup, store, owner, origin, listen, session, cookieId };
}
test('unpublished screener plays an encrypted fixture, charges one admission and stops delivery on revocation', async (t) => {
  const { store, owner, origin, listen, session, cookieId } = await fixture(t, {
    sourceFor: () => createFileSource(sourceFile)
  });
  const film = await openFilm(createFileSource(sourceFile), { previewSeconds: 0 });
  const id = 'f-' + randomUUID(),
    rev = film.revision;
  store.saveFilm(owner, bucket, {
    id,
    revision: rev,
    title: 'Festival cut',
    duration: film.duration,
    rights,
    objectKey: 'cut.mp4',
    previewSeconds: 0
  });
  film.close();
  const { sessionCookie } = await import('../src/workspace-access.js');
  const cookie = sessionCookie(cookieId, 86400, 'filmmaker', false).split(';')[0];
  const manager = origin + '/setup/screeners/' + id;
  const submit = (fields) =>
    fetch(manager, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin },
      body: new URLSearchParams({ csrf: session.csrf, ...fields }),
      redirect: 'manual'
    });
  assert.equal(
    (await submit({ action: 'create', label: 'Press', password: 'film pass', days: 7, limit: 1 })).status,
    303
  );
  const [link] = store.screeningLinks(owner, id);
  assert.match(await (await fetch(manager, { headers: { Cookie: cookie } })).text(), /Press/);
  const catalog = createPublicFilms({ store, sourceFor: () => createFileSource(sourceFile), env: {} });
  const server = await makeServer(null, { catalog, screenerStore: store });
  const viewer = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = viewer + '/s/' + link.token + '/';
  const land = await fetch(url);
  assert.doesNotMatch(await land.text(), /Festival cut/);
  const device = land.headers.get('set-cookie').split(';')[0];
  const post = (name, fields = {}) =>
    fetch(url + name, {
      method: 'POST',
      headers: { Origin: viewer, Cookie: device },
      body: new URLSearchParams(fields),
      redirect: 'manual'
    });
  assert.equal((await fetch(url + 'index.m3u8', { headers: { Cookie: device } })).status, 410);
  assert.equal((await post('unlock', { password: 'wrong' })).status, 403);
  assert.equal((await post('unlock', { password: 'film pass' })).status, 303);
  assert.deepEqual(
    await Promise.all([post('start'), post('start')]).then((xs) => xs.map((x) => x.status)),
    [303, 303]
  );
  assert.match(await (await fetch(url, { headers: { Cookie: device } })).text(), /Festival cut/);
  const media = (name) => fetch(url + name, { headers: { Cookie: device } });
  assert.match(await (await media('index.m3u8')).text(), /#EXT-X-KEY/);
  assert.equal((await (await media('key')).arrayBuffer()).byteLength, 16);
  assert.ok((await (await media('0.ts')).arrayBuffer()).byteLength > 188);
  if (process.env.STREAM_SCREENING_BROWSER === '1') {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium' });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const [key, val] = device.split('=');
      await page.context().addCookies([{ name: key, value: val, url }]);
      await page.goto(url);
      await page.locator('video').evaluate((el) => el.play());
      await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.25);
      assert.ok(await page.locator('video').evaluate((el) => el.clientWidth <= innerWidth));
      await page.locator('video').evaluate((el) => el.pause());
    } finally {
      await browser.close();
    }
  }
  assert.equal((await submit({ action: 'revoke', link: link.id })).status, 303);
  assert.equal((await media('0.ts')).status, 410);
  assert.equal(store.filmPublication(id), undefined);
});
test('verified recipients get separate allowances and revoking one preserves others', async (t) => {
  const { store, owner } = await fixture(t);
  const id = 'f-' + randomUUID();
  store.saveFilm(owner, bucket, { id, title: 'Film', revision: 'cut', rights });
  const link = store.createScreener(owner, id, 'cut', {
    emails: ['a@example.com', 'b@example.com'],
    label: 'Jury',
    deadline: Date.now() + 86400000,
    allowance: 1,
    individual: true,
    password: null
  });
  for (const [device, email] of [
    ['one', 'a@example.com'],
    ['two', 'b@example.com']
  ]) {
    const code = store.screeningChallenge(link, device, email);
    assert.ok(code);
    assert.equal(store.verifyScreeningDevice(link, 'forwarded', code), false);
    assert.equal(store.verifyScreeningDevice(link, device, code), true);
    assert.equal(store.admitScreening(link, device), true);
    assert.equal(store.screeningAccess(link, device).remaining, 0);
  }
  store.manageScreener(owner, id, link, 'remove', 'a@example.com');
  assert.equal(store.screeningAccess(link, 'one'), null);
  assert.ok(store.screeningAccess(link, 'two').session);
});
test('select entire Vimeo library with exceptions, import one original into R2, and skip it on rerun', async (t) => {
  const { store, owner } = await fixture(t);
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 4096);
  (await readFile(sourceFile)).copy(bytes);
  let expired = true,
    interrupted = true,
    firstParts = 0;
  const r2 = filmUploadBucket();
  const conn = { account: '/users/42', name: 'Filmmaker', token: 'test-token' };
  store.saveProvider(owner, 'vimeo', 'connection', conn);
  function source(id) {
    return {
      uri: '/videos/' + id,
      user: { uri: conn.account },
      name: 'Cut ' + id,
      modified_time: '2026-01-01',
      duration: 10,
      download: [
        { quality: 'source', type: 'video/mp4', size: bytes.length, link: 'https://vimeo.com/file/' + id }
      ]
    };
  }
  async function provider(value, opts) {
    const url = new URL(value);
    if (url.hostname === 'api.vimeo.com') {
      assert.equal(opts.headers.Authorization, 'Bearer test-token');
      if (url.pathname === '/me/videos') {
        const first = url.searchParams.get('page') === '1';
        return Response.json({
          data: first ? [source(1)] : [source(2)],
          paging: { next: first ? 'next' : null }
        });
      }
      return Response.json(source(2));
    }
    assert.equal(opts.headers.Authorization, undefined);
    if (expired) {
      expired = false;
      return new Response(null, { status: 403 });
    }
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(opts.headers.Range).map(Number);
    if (start === 0) firstParts++;
    else if (interrupted) {
      interrupted = false;
      return new Response(null, { status: 503 });
    }
    return new Response(bytes.subarray(start, end + 1), {
      status: 206,
      headers: { 'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length }
    });
  }
  const run = vimeoRunner(store, {
    fetchImpl: provider,
    uploadFetch: r2.fetcher,
    sourceFor: (settings) => createR2Source(settings, r2.fetcher)
  });
  store.vimeoStartIndex(owner, conn.account);
  await run();
  const { batch, status } = store.vimeoIndex(owner, conn.account);
  assert.equal(status, 'ready');
  store.vimeoSelect(owner, batch, conn.account, 'all', [], [], '');
  store.vimeoSelect(owner, batch, conn.account, 'page', ['1'], [], '');
  const list = store.vimeoList(owner, batch, conn.account, 1);
  assert.equal(list.summary.count, 1);
  assert.equal(list.summary.bytes, bytes.length);
  assert.equal(
    store.vimeoQueueSelection(
      owner,
      batch,
      conn.account,
      bucket,
      rights,
      2,
      bytes.length,
      list.selectionVersion
    ),
    false
  );
  assert.equal(
    store.vimeoQueueSelection(
      owner,
      batch,
      conn.account,
      bucket,
      rights,
      1,
      bytes.length,
      list.selectionVersion
    ),
    true
  );
  await run();
  const [paused] = store.vimeoJobs(owner);
  assert.equal(paused.status, 'error');
  assert.equal(paused.done, 8 * 1024 * 1024);
  store.vimeoControl(owner, paused.id, 'retry');
  await vimeoRunner(store, {
    fetchImpl: provider,
    uploadFetch: r2.fetcher,
    sourceFor: (settings) => createR2Source(settings, r2.fetcher)
  })();
  assert.equal(firstParts, 1);
  const [job] = store.vimeoJobs(owner);
  assert.equal(job.status, 'ready', job.error);
  assert.equal(store.film(owner, job.id).title, 'Cut 2');
  assert.deepEqual([...r2.objects.values()][0].data, bytes);
  assert.equal(store.vimeoList(owner, batch, conn.account, 1).rows.find((r) => r.id === '2').eligible, 0);
});
test('billing permissions, independent account meters and rate changes', async () => {
  const report = await cloudflareReport(
    bucket,
    'fixture',
    async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('payment-methods'))
        return Response.json({ success: true, result: [{ type: 'PAYPAL', default: true }] });
      if (path.endsWith('subscriptions'))
        return Response.json({
          success: true,
          result: [{ rate_plan: { id: 'r2_standard', public_name: 'R2 Standard' } }]
        });
      if (path.endsWith('/metrics'))
        return Response.json({ success: true, result: { standard: { published: { payloadSize: 8e9 } } } });
      return new Response(null, { status: 403 });
    },
    Date.UTC(2026, 11, 11)
  );
  assert.equal(report.payment, 'present');
  assert.equal(report.bytes, 8e9);
  assert.equal(report.cost, null);
  assert.equal(storageEstimate(report, 42e9, Date.UTC(2026, 11, 11)), '$0.60');
  assert.equal(storageEstimate(report, 42e9, Date.UTC(2027, 3, 1)), '$0.74');
  assert.equal(storageEstimate(null, 42e9, Date.UTC(2026, 11, 11)), '$0.48–$0.63');
});
test('period forecast prices prorated storage and rounds each request class independently', () => {
  const now = Date.UTC(2026, 11, 11);
  const report = {
    bytes: 8e9,
    storageUsed: 2.6,
    classA: 400000,
    classB: 4000000,
    period: '2026-12-01',
    periodEnd: '2027-01-01',
    through: '2026-12-11',
    started: '2026-01-01'
  };
  assert.equal(periodEstimate(report, 0, now), '$5.58');
  assert.equal(periodEstimate(report, 42e9, now), '$5.99');
  assert.equal(periodEstimate({ ...report, classA: null }, 0, now), null);
  assert.equal(periodEstimate({ ...report, custom: true }, 0, now), null);
});
test('group privacy, watch coverage, deduplication and program transitions', async (t) => {
  const { store, owner } = await fixture(t);
  const film = 'example',
    rev = 'cut';
  const raw = JSON.stringify({
    seq: 1,
    seconds: 12,
    covered: 10,
    duration: 60,
    bins: [0, 3, 3],
    stalls: 2,
    failed: false,
    startup: 300
  });
  store.recordAudience(owner, film, rev, 'rent', 'playback-event-001', raw);
  store.recordAudience(owner, film, rev, 'rent', 'playback-event-001', raw);
  store.recordProgramStart(owner, 'program', rev, 'rent', 'program-event-001');
  store.recordProgramStart(owner, 'program', rev, 'rent', 'program-event-001');
  const report = store.audienceReport(owner, film, rev, 'rent', 30);
  assert.equal(report.starts, 1);
  assert.equal(report.complete, 0);
  assert.deepEqual(report.bins, { 0: 1, 3: 1 });
  assert.equal(store.programStarts(owner, 'program', rev, 'rent', 30), 1);
  for (let i = 0; i < 10; i++)
    store.recordAudience(owner, film, rev, 'screener', 'screening-event-00' + i, raw, 'verified-' + i);
  assert.equal(store.audienceReport(owner, film, rev, 'screener', 30).starts, 0);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 86400000);
  assert.equal(store.audienceReport(owner, film, rev, 'screener', 30).starts, 10);
  store.recordAudience(owner, film, 'small', 'screener', 'screening-event-001', raw, 'one-recipient');
  t.mock.method(Date, 'now', () => now + 10 * 86400000);
  store.pruneAudience();
  assert.equal(store.audienceReport(owner, film, rev, 'screener', 30).starts, 10);
  assert.equal(store.audienceReport(owner, film, 'small', 'screener', 30).starts, 0);
  assert.equal(store.programStarts(owner, 'program', rev, 'rent', 30), 1);
});
test('OAuth callback, throttled library refresh and invalid payment prevent a transfer', async (t) => {
  const env = { VIMEO_CLIENT_ID: 'app', VIMEO_CLIENT_SECRET: 'secret' };
  let rateLimited = true,
    apiCalls = 0;
  const provider = async (url, init) => {
    if (new URL(url).pathname === '/oauth/access_token') {
      assert.equal(init.method, 'POST');
      assert.equal(init.body.get('code'), 'test-code');
      return Response.json({
        access_token: 'abc',
        scope: 'public private video_files',
        user: { uri: '/users/456', name: 'Jury' }
      });
    }
    apiCalls++;
    if (rateLimited) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    return Response.json({
      data: [
        {
          uri: '/videos/12',
          name: 'Festival',
          duration: 60,
          user: { uri: '/users/456' },
          download: [{ quality: 'source', type: 'video/mp4', size: 10000 }]
        }
      ],
      paging: { next: null }
    });
  };
  const { store, owner, origin, session, cookieId } = await fixture(t, { env, reportFetch: provider });
  const { sessionCookie } = await import('../src/workspace-access.js');
  const cookie = sessionCookie(cookieId, 86400, 'filmmaker', false).split(';')[0];
  const url = origin + '/setup/vimeo';
  const post = (data) =>
    fetch(url, {
      method: 'POST',
      headers: { Origin: origin, Cookie: cookie },
      redirect: 'manual',
      body: new URLSearchParams({ csrf: session.csrf, ...data })
    });
  const get = (path) => fetch(path, { headers: { Cookie: cookie }, redirect: 'manual' });
  const auth = await (await post({ action: 'connect' })).text();
  assert.match(auth, /Authorize access on Vimeo/);
  const state = store.providerData(owner, 'vimeo', 'oauth').state;
  assert.equal((await get(url + '/callback?code=test-code&state=wrong')).status, 403);
  assert.equal((await get(url + '/callback?code=test-code&state=' + state)).status, 303);
  await post({ action: 'refresh' });
  for (let i = 0; i < 20 && !store.vimeoCooling('/users/456'); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(store.vimeoCooling('/users/456'), true);
  assert.equal(apiCalls, 1);
  const now = Date.now();
  rateLimited = false;
  t.mock.method(Date, 'now', () => now + 61000);
  await vimeoRunner(store, { fetchImpl: provider })();
  const { batch } = store.vimeoIndex(owner, '/users/456');
  assert.match(await (await get(url)).text(), /Festival/);
  await post({ action: 'all', batch });
  const { summary, selectionVersion } = store.vimeoList(owner, batch, '/users/456', 1);
  assert.equal(summary.count, 1);
  const destination = store.maker(owner).r2;
  store.saveProvider(owner, 'cf-report', destination.accountId, { payment: 'expired', checked: Date.now() });
  const blocked = await post({
    action: 'import',
    batch,
    count: 1,
    bytes: summary.bytes,
    destination: JSON.stringify(destination),
    rights: 'yes',
    selectionVersion
  });
  assert.match(await blocked.text(), /Update your primary payment method/);
  assert.equal(store.vimeoJobs(owner).length, 0);
});

test('whole-library selection spans three picker pages and a changed selection needs a fresh confirmation', async (t) => {
  const { store, owner } = await fixture(t);
  const account = '/users/88';
  const data = Array.from({ length: 123 }, (_, i) => ({
    id: String(i + 1),
    title: 'Selection ' + i,
    version: 'r1',
    size: 100,
    duration: 10,
    original: true,
    folderId: i < 30 ? 'jury' : 'archive',
    folder: i < 30 ? 'Jury' : 'Archive',
    reason: i === 122 ? 'Download unavailable' : ''
  }));
  store.vimeoStartIndex(owner, account);
  for (const [index, page] of [data.slice(0, 100), data.slice(100)].entries()) {
    const claim = store.vimeoClaimIndex();
    store.vimeoIndexPage(owner, claim.batch, claim.lease, page, index === 0);
  }
  const { batch } = store.vimeoIndex(owner, account);
  const list = (page) => store.vimeoList(owner, batch, account, page);
  const select = (mode, ids = [], chosen = [], folder = '') =>
    store.vimeoSelect(owner, batch, account, mode, ids, chosen, folder);
  select('folder', [], [], 'jury');
  assert.equal(list(1).summary.count, 30);
  select('all');
  assert.equal(list(3).rows.length, 23);
  select('page', ['1'], []);
  select('page', ['121'], []);
  const before = list(3);
  assert.equal(before.summary.bytes, 12000);
  select('page', ['1', '2'], ['1']);
  assert.equal(
    store.vimeoQueueSelection(owner, batch, account, bucket, rights, 120, 12000, before.selectionVersion),
    false
  );
  assert.ok(
    store.vimeoQueueSelection(owner, batch, account, bucket, rights, 120, 12000, list(1).selectionVersion)
  );
  const jobs = [...store.vimeoJobs(owner, 1), ...store.vimeoJobs(owner, 2)];
  assert.equal(jobs.length, 120);
  assert.ok(jobs.every((job) => !['2', '121', '123'].includes(job.item.id)));
  assert.equal(list(3).summary.count, 0);
});

test('mailbox verification uses the invited address and pause, resume and expiry apply to an admitted viewer', async (t) => {
  const { store, owner, listen } = await fixture(t);
  const id = 'f-' + randomUUID();
  store.saveFilm(owner, bucket, {
    id,
    title: 'Invitation only',
    revision: 'r1',
    rights,
    objectKey: 'private.mp4'
  });
  const expires = Date.now() + 60000;
  const link = store.createScreener(owner, id, 'r1', {
    label: 'Press',
    emails: ['jury@example.test'],
    password: null,
    individual: false,
    allowance: 1,
    deadline: expires
  });
  const [{ token }] = store.screeningLinks(owner, id);
  let mail;
  const env = { RESEND_API_KEY: 'test', STREAM_RECOVERY_FROM: 'sender@example.test' };
  const server = await makeServer(null, {
    screenerStore: store,
    demoEnv: env,
    mailFetch: async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      mail = JSON.parse(options.body);
      return Response.json({ id: 'test' });
    }
  });
  const origin = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = origin + '/s/' + token + '/';
  const landing = await fetch(base);
  const cookie = landing.headers.get('set-cookie').split(';')[0];
  const post = (action, data) =>
    fetch(base + action, {
      method: 'POST',
      headers: { Origin: origin, Cookie: cookie },
      redirect: 'manual',
      body: new URLSearchParams(data)
    });
  assert.equal((await post('request', { email: 'other@example.test' })).status, 200);
  assert.equal(mail, undefined);
  assert.equal((await post('request', { email: 'jury@example.test' })).status, 200);
  assert.deepEqual(mail.to, ['jury@example.test']);
  const code = mail.text.trim().split(/\s+/).at(-1);
  assert.equal((await post('verify', { code })).status, 303);
  assert.equal((await post('verify', { code })).status, 403);
  assert.equal((await post('start', {})).status, 303);
  store.manageScreener(owner, id, link, 'pause');
  assert.equal((await fetch(base + 'key', { headers: { Cookie: cookie } })).status, 410);
  store.manageScreener(owner, id, link, 'resume');
  assert.equal((await post('start', {})).status, 303);
  t.mock.method(Date, 'now', () => expires + 1);
  assert.equal((await post('start', {})).status, 410);
});
