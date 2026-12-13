import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { createSetup } from '../src/setup.js';
import { renderSettingsPage } from '../src/setup-view.js';
import { makeServer } from '../src/server.js';
import { createPublicFilms } from '../src/public-films.js';
import { createFileSource, createR2Source } from '../src/source.js';
import { openFilm } from '../src/media.js';
import { vimeoRunner } from '../src/vimeo-import.js';
import { cloudflareReport, periodEstimate, storageEstimate } from '../src/storage-billing.js';
import { refreshDueReports } from '../src/cloudflare-reporting.js';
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
    prices: { rent: null, buy: null },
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
  assert.equal((await submit({ action:'create', label:'Review', scope:'unknown', days:7 })).status, 422);
  assert.equal((await submit({ action:'create', label:'Review', scope:'person', days:7 })).status, 422);
  assert.deepEqual(store.screeningLinks(owner, id), []);
  assert.equal(
    (await submit({ action: 'create', label: 'Press', password: 'film pass', days: 7, limit: 1 })).status,
    303
  );
  const [link] = store.screeningLinks(owner, id);
  assert.equal(store.filmPublication(id), undefined, 'private screening does not publish the film');
  assert.ok(store.setFilmPublication(owner, id, false, { archive: true }));
  assert.equal((await submit({ action: 'create', label: 'New', days: 7 })).status, 409);
  assert.match(await (await fetch(manager, { headers: { Cookie: cookie } })).text(), /Press/);
  const catalog = createPublicFilms({ store, sourceFor: () => createFileSource(sourceFile), env: {} });
  const server = await makeServer(null, { catalog, screenerStore: store });
  const viewer = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = viewer + '/s/' + link.token + '/';
  const land = await fetch(url);
  assert.equal(land.headers.get('referrer-policy'), 'strict-origin');
  assert.equal(land.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(land.headers.get('x-frame-options'), 'DENY');
  assert.equal(land.headers.get('x-robots-tag'), 'noindex');
  assert.match(land.headers.get('cache-control'), /no-store/);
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
  assert.equal((await post('unlock', [['password','film pass'],['password','wrong']])).status, 400);
  assert.equal((await fetch(url + 'unlock', {method:'POST', headers:{Origin:viewer, Cookie:device},
    body:'password=film+pass'})).status, 415);
  assert.equal((await post('unlock', { password: 'wrong' })).status, 403);
  assert.equal((await post('unlock', { password: 'film pass' })).status, 303);
  assert.deepEqual(
    await Promise.all([post('start'), post('start')]).then((xs) => xs.map((x) => x.status)),
    [303, 303]
  );
  assert.match(await (await fetch(url, { headers: { Cookie: device } })).text(), /Festival cut/);
  assert.ok(store.restoreTitle(owner, id));
  assert.equal(store.setFilmInfo(owner, id, {}, 'Festival premiere'), true);
  assert.match(await (await fetch(url, { headers: { Cookie: device } })).text(), /Festival premiere/);
  const media = (name) => fetch(url + name, { headers: { Cookie: device } });
  assert.match(await (await media('index.m3u8')).text(), /#EXT-X-KEY/);
  assert.equal((await (await media('key')).arrayBuffer()).byteLength, 16);
  assert.ok((await (await media('0.ts')).arrayBuffer()).byteLength > 188);
  if (process.env.STREAM_SCREENING_BROWSER === '1') {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium' });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await submit({ action: 'create', label: 'Browser screening', password: 'second pass', days: 7, limit: 1 });
      const separate = store.screeningLinks(owner, id).find((entry) => entry.label === 'Browser screening');
      await page.goto(viewer + '/s/' + separate.token + '/');
      await page.getByLabel('Password').fill('second pass');
      await page.getByRole('button', { name: 'Open screening' }).click();
      await page.getByRole('button', { name: 'Play film' }).click();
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
  assert.equal(store.filmPublication(id).published, 0);
});
test('a private program link plays the saved lineup under one admission', async t => {
  const sourceFor = () => createFileSource(sourceFile);
  const { store, owner, origin, listen, session, cookieId } = await fixture(t, { sourceFor });
  const media = await openFilm(sourceFor(), { previewSeconds: 0 });
  const titles = ['Welcome', 'First feature', 'Second feature'];
  const members = titles.map((title, i) => {
    const id = 'f-' + randomUUID();
    store.saveFilm(owner, bucket, {id, title, revision:media.revision, duration:media.duration,
      rights, objectKey:i + '.mp4', previewSeconds:0, prices:{rent:null, buy:null}});
    return {filmId:id, role:i === 0 ? 'opening' : 'film'};
  });
  media.close();
  const draft = store.createProgram(owner);
  const program = store.saveProgram(owner, draft.id, {...draft, title:'Jury lineup', members, rights, previewSeconds:0,
    prices:{rent:null, buy:null}}, draft.version);
  const { sessionCookie } = await import('../src/workspace-access.js');
  const cookie = sessionCookie(cookieId, 86400, 'filmmaker', false).split(';')[0];
  const manager = origin + '/setup/screeners/' + program.id;
  const submit = fields => fetch(manager, {method:'POST', headers:{Cookie:cookie, Origin:origin},
    body:new URLSearchParams({csrf:session.csrf, ...fields}), redirect:'manual'});
  const workspace = await (await fetch(manager, {headers:{Cookie:cookie}})).text();
  assert.match(workspace, /<h3>Create screening link<\/h3>/);
  assert.doesNotMatch(workspace, /<(?:summary|h[1-6])>Screening links<|<summary>Create screening link</i);
  assert.equal((await submit({action:'create', label:'Selection jury', days:3, limit:1, password:'jury pass', version:program.version})).status, 303);
  const [link] = store.screeningLinks(owner, program.id);
  const updated = store.saveProgram(owner, program.id, {...program, title:'Changed lineup', members:[members[2],members[1]]}, program.version);
  assert.equal((await submit({action:'create', label:'Old form', days:3, version:program.version})).status, 409);
  assert.ok(store.setFilmPublication(owner, members[1].filmId, false, { archive: true }));
  assert.equal((await submit({action:'create', label:'Archived member', days:3, version:updated.version})).status, 422);
  assert.match(await (await fetch(manager, {headers:{Cookie:cookie}})).text(), /Restore or remove archived films/);
  const catalog = createPublicFilms({store, sourceFor, env:{}});
  const server = await makeServer(null, {catalog, screenerStore:store});
  const viewer = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = viewer + '/s/' + link.token + '/';
  async function openDevice() {
    const landing = await fetch(url);
    assert.doesNotMatch(await landing.text(), /Jury lineup|First feature|Welcome/);
    const device = landing.headers.get('set-cookie').split(';')[0];
    const get = path => fetch(url + path, {headers:{Cookie:device}, redirect:'manual'});
    const post = (path, fields = {}) => fetch(url + path, {method:'POST', headers:{Cookie:device, Origin:viewer},
      body:new URLSearchParams(fields), redirect:'manual'});
    return {get, post};
  }
  const {get, post} = await openDevice();
  assert.equal((await get('item/0/key')).status, 410);
  assert.equal((await post('unlock', {password:'jury pass'})).status, 303);
  assert.match(await (await get('')).text(), /Jury lineup/);
  assert.equal((await get('item/1/index.m3u8')).status, 410);
  assert.equal((await post('start')).status, 303);
  assert.equal((await get('')).headers.get('location'), new URL('item/0/', url).pathname);
  assert.equal((await get('item/3/')).status, 410);
  const other = await openDevice();
  await other.post('unlock', {password:'jury pass'});
  assert.equal((await other.post('start')).status, 403);
  const keys = [];
  let admission;
  for (const [i, title] of titles.entries()) {
    const path = 'item/' + i + '/';
    const player = await (await get(path)).text();
    assert.match(player, new RegExp('aria-current="page">' + title + '<'));
    const sessionId = /data-session="([^"]+)"/.exec(player)[1];
    admission ??= sessionId;
    assert.equal(sessionId, admission);
    assert.equal((await get('')).headers.get('location'), new URL(path, url).pathname);
    assert.match(await (await get(path + 'index.m3u8')).text(), /#EXT-X-KEY/);
    keys.push(Buffer.from(await (await get(path + 'key')).arrayBuffer()).toString('hex'));
    assert.ok((await (await get(path + '0.ts')).arrayBuffer()).byteLength > 188);
    assert.equal((await post(path + 'progress', {session:admission, ended:'1', report:'{}'})).status, 204);
  }
  assert.equal(new Set(keys).size, titles.length);
  assert.match(await (await get('')).text(), /0 screenings remaining/);
  assert.equal((await get('item/0/key')).status, 410);
  const analytics = await (await fetch(origin + '/setup/dashboard?tab=analytics&kind=screener&film=' + program.id, {headers:{Cookie:cookie}})).text();
  assert.match(analytics, /Minutes watched/);
  assert.match(analytics, /Second feature/);
  const titleReport = await (await fetch(origin + '/setup/dashboard?tab=analytics&kind=screener&film=' + program.id +
    '&member=' + members[0].filmId, {headers:{Cookie:cookie}})).text();
  assert.match(titleReport, /<h4>Welcome<\/h4>/);
  assert.match(titleReport, /No viewing data to show with these filters/);
  assert.ok(store.restoreTitle(owner, members[1].filmId));
  if (process.env.STREAM_SCREENING_BROWSER === '1') {
    assert.equal((await submit({action:'create', label:'Updated lineup', days:3, limit:1, version:updated.version})).status, 303);
    const [newLink] = store.screeningLinks(owner, program.id);
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({channel:process.env.STREAM_BROWSER_CHANNEL || 'chromium'});
    try {
      const page = await browser.newPage({viewport:{width:390, height:844}});
      await page.goto(viewer + '/s/' + newLink.token + '/');
      await page.getByRole('button', {name:'Open screening'}).click();
      await page.getByRole('button', {name:'Play program'}).click();
      await page.getByText('1 of 2 · Second feature', {exact:true}).waitFor();
      const video = page.locator('video');
      await video.evaluate(el => el.play());
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0.25);
      await video.evaluate(el => { el.currentTime = el.duration - 0.4; });
      await page.getByText('2 of 2 · First feature', {exact:true}).waitFor();
      await page.goto(viewer + '/s/' + newLink.token + '/');
      assert.match(page.url(), /\/item\/1\/$/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally {
      await browser.close();
    }
  }
  assert.equal((await submit({action:'revoke', link:link.id})).status, 303);
  assert.equal((await get('')).status, 410);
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
  assert.deepEqual(store.film(owner, job.id).prices, { rent: null, buy: null });
  assert.deepEqual([...r2.objects.values()][0].data, bytes);
  assert.equal(store.vimeoList(owner, batch, conn.account, 1).rows.find((r) => r.id === '2').eligible, 0);
});
async function reportingFixture(t, configured = true) {
  const env = configured ? { CLOUDFLARE_OAUTH_CLIENT_ID: 'example-client', CLOUDFLARE_OAUTH_CLIENT_SECRET: 'private-client-secret' } : {};
  const calls = [];
  const provider = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, ...options });
    if (path === '/oauth2/token') {
      const renewing = options.body.get('grant_type') === 'refresh_token';
      if (options.body.get('code') === 'fail') throw new Error('private-client-secret');
      return Response.json({
        token_type: 'Bearer', expires_in: 3600, access_token: renewing ? 'usage-two' : options.body.get('code'),
        refresh_token: renewing ? 'rotated-refresh' : 'first-refresh'
      });
    }
    if (path === '/oauth2/revoke') return new Response(null, { status: 200 });
    const auth = options.headers.Authorization;
    if (auth === 'Bearer billing-only' && path.endsWith('/payment-methods'))
      return Response.json({ success: true, result: [{ default: true }] });
    if (/^Bearer usage-(one|two)$/.test(auth) && path.endsWith('/r2/metrics'))
      return Response.json({ success: true, result: { standard: { published: { payloadSize: 12e9 } } } });
    return new Response(null, { status: 403 });
  };
  const f = await fixture(t, { env, reportFetch: provider });
  const headers = { Cookie: 'stream_setup=' + f.cookieId, Origin: f.origin };
  const get = path => fetch(f.origin + path, { headers, redirect: 'manual' });
  const post = (action, fields) => fetch(f.origin + '/setup/r2/billing', {
    method: 'POST', headers, redirect: 'manual',
    body: new URLSearchParams({ action, csrf: f.session.csrf, account: bucket.accountId, ...fields })
  });
  const start = async () => new URL((await post('connect')).headers.get('location'));
  const callback = (url, code) => get('/setup/r2/billing/callback?state=' + url.searchParams.get('state') + '&code=' + code);
  const read = service => f.store.providerData(f.owner, service, bucket.accountId);
  return { ...f, calls, get, post, start, callback, read, provider, env };
}

test('Cloudflare consent connects R2 usage without a pasted token and refreshes separately from billing', async t => {
  const { origin, store, owner, calls, get, post, start, callback, read } = await reportingFixture(t);
  const page = await get('/setup/settings');
  assert.match(page.headers.get('content-security-policy'), /form-action [^;]*https:\/\/dash.cloudflare.com/);
  const html = await page.text();
  assert.match(html, /Connect with Cloudflare/);
  assert.doesNotMatch(html, /name="token"|private-client-secret/);
  assert.equal((await post('connect', { csrf: 'invalid' })).status, 403);
  assert.equal((await post('connect', { account: 'wrong' })).status, 409);
  const auth = await start();
  assert.equal(auth.origin + auth.pathname, 'https://dash.cloudflare.com/oauth2/auth');
  assert.equal(auth.searchParams.get('redirect_uri'), origin + '/setup/r2/billing/callback');
  assert.equal(auth.searchParams.get('scope'), 'workers-r2.metadata_read account-analytics.read offline_access');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.doesNotMatch(auth.href, /secret|usage-one|account-api-tokens/);
  const result = await callback(auth, 'usage-one');
  assert.equal(result.headers.get('location'), '/setup/settings?reporting=billing#reporting');
  const details = await (await get(result.headers.get('location'))).text();
  assert.match(details, /Storage usage is connected/);
  assert.match(details, /Skip for now/);
  assert.doesNotMatch(details, /account_analytics|workers_r2|usage-one|first-refresh/);
  assert.equal(calls[0].body.get('redirect_uri'), auth.searchParams.get('redirect_uri'));
  assert.equal(createHash('sha256').update(calls[0].body.get('code_verifier')).digest('base64url'), auth.searchParams.get('code_challenge'));
  assert.equal(calls[0].headers.Authorization, 'Basic ' + Buffer.from('example-client:private-client-secret').toString('base64'));
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(1).every(c => c.headers.Authorization === 'Bearer usage-one' && !c.path.includes('payment')));
  assert.equal(read('cf-report').bytes, 12e9);
  assert.equal(read('cf-report').payment, 'unknown');
  assert.equal(read('cf-token'), null);
  assert.equal(read('cf-oauth'), null);
  assert.equal(read('cf-usage').refresh, 'first-refresh');
  const usage = await (await get('/setup/settings')).text();
  assert.match(usage, /12 GB/);
  assert.match(usage, /Add billing details/);
  assert.doesNotMatch(usage, /usage-one|first-refresh|name="token"|Primary payment method on file/);
  assert.match((await callback(auth, 'usage-one')).headers.get('location'), /expired/);
  assert.equal(calls.length, 4);

  store.saveProvider(owner, 'cf-usage', bucket.accountId, { ...read('cf-usage'), expires: 0 });
  await post('refresh');
  assert.equal(calls[4].body.get('refresh_token'), 'first-refresh');
  assert.equal(read('cf-usage').refresh, 'rotated-refresh');
  const manual = await (await get('/setup/settings?reporting=token')).text();
  assert.match(decodeURIComponent(manual), /"key":"billing","type":"read"/);
  assert.doesNotMatch(manual, /account_analytics|workers_r2/);
  await post('refresh', { token: 'billing-only' });
  assert.equal(read('cf-report').payment, 'present');
  assert.equal(read('cf-report').bytes, 12e9);
  const api = calls.slice(-6);
  assert.equal(api.filter(c => c.headers.Authorization === 'Bearer billing-only').length, 3);
  assert.equal(api.filter(c => c.headers.Authorization === 'Bearer usage-two').length, 3);
  await post('disconnect');
  assert.deepEqual(calls.slice(-2).map(c => c.body.get('token')), ['rotated-refresh', 'usage-two']);
  for (const service of ['cf-report', 'cf-usage', 'cf-token']) assert.equal(read(service), null);
  assert.equal(store.maker(owner).r2.bucket, bucket.bucket);
});

test('Cloudflare approval binds the session and account, handles denial and keeps previous reporting on errors', async t => {
  const { store, owner, calls, get, post, start, callback, read } = await reportingFixture(t);
  const url = await start();
  const state = url.searchParams.get('state');
  const path = '/setup/r2/billing/callback?state=';
  assert.match((await get(path + 'wrong&code=test')).headers.get('location'), /expired/);
  const pending = read('cf-oauth');
  store.saveProvider(owner, 'cf-oauth', bucket.accountId, { ...pending, session: 'other' });
  assert.match((await callback(url, 'usage-one')).headers.get('location'), /expired/);
  store.saveProvider(owner, 'cf-oauth', bucket.accountId, { ...pending, until: 0 });
  assert.match((await callback(url, 'usage-one')).headers.get('location'), /expired/);
  store.saveProvider(owner, 'cf-oauth', bucket.accountId, pending);
  assert.match((await get(path + state + '&error=access_denied')).headers.get('location'), /cancelled/);
  assert.equal(calls.length, 0);
  assert.match((await callback(await start(), 'fail')).headers.get('location'), /unavailable/);
  assert.match((await callback(await start(), 'wrong-account')).headers.get('location'), /account/);
  assert.equal(read('cf-usage'), null);
  assert.equal(read('cf-report'), null);
  await post('refresh', { token: 'billing-only' });
  const report = read('cf-report');
  assert.equal(report.payment, 'present');
  assert.match((await post('refresh', { token: 'invalid-token' })).headers.get('location'), /invalid/);
  assert.equal(read('cf-token'), 'billing-only');
  assert.deepEqual(read('cf-report'), report);
  const waiting = await start();
  store.saveBucket(owner, { ...bucket, accountId: 'e'.repeat(32) });
  assert.match((await callback(waiting, 'usage-one')).headers.get('location'), /expired/);
  assert.deepEqual(read('cf-report'), report);
});

test('without OAuth configuration, Storage offers a prefilled read-only template and existing tokens still refresh', async t => {
  const { post, get, read } = await reportingFixture(t, false);
  const html = await (await get('/setup/settings')).text();
  assert.match(html, /Set up reporting/);
  assert.doesNotMatch(html, /name="token"|Connect with Cloudflare/);
  const guided = await (await get('/setup/settings?reporting=setup')).text();
  assert.match(guided, /Set up automatic reporting/);
  assert.match(guided, /Skip for now/);
  assert.match(guided, /Workers R2 Storage Metadata Read/);
  const template = new URL(guided.match(/href="(https:\/\/dash.cloudflare.com\/\?to=\/:account\/api-tokens[^"]+)"/)[1].replaceAll('&amp;', '&'));
  assert.deepEqual(JSON.parse(template.searchParams.get('permissionGroupKeys')), [
    { key: 'billing', type: 'read' }, { key: 'account_analytics', type: 'read' }
  ]);
  const manual = await (await get('/setup/settings?reporting=token')).text();
  assert.match(decodeURIComponent(manual), /"key":"account_analytics","type":"read"/);
  assert.match(manual, /name="token"/);
  await post('refresh', { token: 'billing-only' });
  await post('refresh');
  assert.equal(read('cf-report').payment, 'present');
  assert.doesNotMatch(await (await get('/setup/settings')).text(), /billing-only|name="token"/);
  await post('disconnect');
  assert.equal(read('cf-token'), null);
});

test('scheduled Cloudflare checks renew access, preserve a failed reading and retry independently of visits', async t => {
  const { store, owner, post, start, callback, read, env, provider, calls, get } = await reportingFixture(t);
  const now = Date.now(), hour = 3600000;
  let time = now;
  t.mock.method(Date, 'now', () => time);
  await callback(await start(), 'usage-one');
  await post('refresh', { token: 'billing-only' });
  const first = read('cf-report');
  const initialCalls = calls.length;
  time += 6 * hour - 1;
  await refreshDueReports(store, env, provider);
  assert.equal(calls.length, initialCalls);
  time++;
  await refreshDueReports(store, env, (url, options) => new URL(url).pathname === '/oauth2/token'
    ? provider(url, options) : new Response(null, { status: 503 }));
  assert.equal(read('cf-usage').refresh, 'rotated-refresh');
  assert.deepEqual(read('cf-report'), first);
  assert.match(await (await get('/setup/settings')).text(), /This is the last report we received\. We'll try again in an hour/);
  time += hour - 1;
  assert.equal(store.dueReports().length, 0);
  time++;
  await Promise.all([refreshDueReports(store, env, provider), refreshDueReports(store, env, provider)]);
  assert.equal(read('cf-report').checked, time);
  assert.equal(read('cf-report').payment, 'present');
  assert.equal(calls.length, initialCalls + 8);
  assert.equal(store.reportFailed(owner, bucket.accountId), false);
  store.saveBucket(owner, { ...bucket, bucket: 'another-film-bucket' });
  await refreshDueReports(store, env, provider);
  assert.equal(read('cf-report').bucket, 'another-film-bucket');
  assert.equal(store.dueReports().length, 0);
  store.saveBucket(owner, { ...bucket, accountId: 'd'.repeat(32) });
  time += 6 * hour;
  assert.equal(store.dueReports().length, 0);
  store.saveBucket(owner, bucket);
  assert.equal(store.dueReports().length, 1);
  await post('disconnect');
  assert.equal(store.dueReports().length, 0);
});

test('a disconnect during an automatic check cannot restore a token or report', async t => {
  const { store, post, read, env, provider } = await reportingFixture(t, false);
  await post('refresh', { token: 'billing-only' });
  const later = Date.now() + 7 * 3600000;
  t.mock.method(Date, 'now', () => later);
  const pause = Promise.withResolvers();
  const pending = refreshDueReports(store, env, async (...args) => {
    await pause.promise;
    return provider(...args);
  });
  assert.match((await post('refresh')).headers.get('location'), /busy/);
  await post('disconnect');
  pause.resolve();
  await pending;
  assert.equal(read('cf-report'), null);
  assert.equal(read('cf-token'), null);
  assert.equal(store.dueReports().length, 0);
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
test('Storage separates bucket size, account allowances and projected costs without repeating actions', t => {
  const checked = Date.UTC(2026, 11, 12, 18, 16);
  t.mock.method(Date, 'now', () => checked);
  const report = {
    checked, subscription: 'R2 Standard', storageClass: 'Standard', payment: 'present',
    bucketBytes: 1e7, bytes: 9.99e9, storageUsed: 8.2, classA: 820000, classB: 320000, cost: 0,
    period: '2026-12-01', periodEnd: '2027-01-01', through: '2026-12-11T19:22:32Z'
  };
  const render = billing => renderSettingsPage({
    csrf: 'form-token', r2: { ...bucket, status: 'ready', billing }
  });
  const html = render(report);
  assert.match(html, /library<\/strong> · Standard bucket · 0\.01 GB/);
  assert.match(html, /Current Standard storage · <strong>9\.99 GB/);
  assert.match(html, /Dec 1, 2026 – Jan 1, 2027 \(UTC\)/);
  assert.match(html, /8\.2 \/ 10 GB-month/);
  assert.match(html, /820,000 of 1,000,000 requests \(82%\)/);
  assert.match(html, /320,000 of 10,000,000 requests \(3%\)/);
  assert.match(html, /Approaching allowance · Storage and Class A requests/);
  assert.match(html, /Projected this period<\/dt><dd>\$9\.08/);
  assert.match(html, /Reported so far<\/dt><dd>\$0\.00/);
  assert.match(html, /Storage only \(full month\)<\/dt><dd>\$0\.00/);
  assert.match(html, /Every 6 hours.*Last checked Dec 12, 2026, 6:16 PM UTC/);
  for (const text of ['Approaching allowance', 'Replace R2 key', 'Use a different bucket',
    'Storage setup and pricing FAQ', 'Refresh report', 'Replace reporting token', 'Disconnect reporting',
    `https://dash.cloudflare.com/${bucket.accountId}/billing`]) {
    assert.equal(html.split(text).length - 1, 1, text);
  }
  const partial = render({ ...report, classA: 1200000, classB: null, bucketBytes: null, payment: 'expired' });
  assert.match(partial, /Size unavailable/);
  assert.match(partial, /Allowance reached · Class A requests/);
  assert.match(partial, /1,200,000 of 1,000,000 requests \(120%\)"\s+max="1000000" value="1000000"/);
  assert.equal(partial.match(/<progress /g).length, 2);
  assert.match(partial, /Insufficient data/);
  assert.match(partial, /Update the expired primary card/);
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
        scope: 'public private video_files email',
        user: { uri: '/users/456', name: 'Jury' }
      });
    }
    if (new URL(url).pathname === '/me') {
      assert.deepEqual(new URL(url).searchParams.get('fields').split(','), ['uri', 'name', 'email']);
      return Response.json({ uri: '/users/456', name: 'Festival jury', email: 'jury@example.test' });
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
          download: [{ quality: 'hd', type: 'video/mp4', size: 10000 }]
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
  const disconnected = await (await get(url + '?step=transfers')).text();
  assert.match(disconnected, />Connection<\/a>/);
  assert.doesNotMatch(disconnected, />(Library|Transfers)<\/a>/);
  const auth = await (await post({ action: 'connect' })).text();
  assert.match(auth, /scope=public\+private\+video_files\+email/);
  assert.match(auth, /Authorize access on Vimeo/);
  const state = store.providerData(owner, 'vimeo', 'oauth').state;
  assert.equal((await get(url + '/callback?code=test-code&state=wrong')).status, 403);
  const callback = url + '/callback?code=test-code&state=' + state;
  for (const extra of ['&state=other', '&code=other']) assert.equal((await get(callback + extra)).status, 403);
  const connected = await get(callback);
  assert.equal(connected.status, 303);
  assert.equal(connected.headers.get('referrer-policy'), 'strict-origin');
  assert.equal((await get(callback)).status, 403);
  const profile = await (await get(url + '?tab=connection')).text();
  assert.match(profile, /jury@example\.test/);
  assert.match(profile, /<h2>Festival jury<\/h2>/);
  assert.match(await (await get(url + '?tab=connections')).text(), /<h2>Festival jury<\/h2>/);
  assert.match(profile, />Disconnect<\/button>/);
  assert.doesNotMatch(profile, />Refresh library<|>Transfers<\/a>/);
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
  const review = await post({ action: 'page', batch, visible: '12', selected: '12', navigate: 'review' });
  assert.equal(review.status, 303);
  assert.match(review.headers.get('location'), /step=review/);
  const reviewPage = await get(new URL(review.headers.get('location'), origin));
  const reviewHtml = await reviewPage.text();
  assert.match(reviewHtml, /Import 1 video</);
  assert.match(reviewHtml, /Import the streaming copy of "Festival"/);
  assert.match(reviewHtml, /To sell a download, you'll need the original file/);
  assert.equal(store.vimeoJobs(owner).length, 0, 'Reviewing the selection does not queue a transfer');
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
  await post({ action: 'disconnect' });
  assert.doesNotMatch(await (await get(url)).text(), /jury@example\.test|>Library<\/a>/);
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

test('Vimeo library toggles selection across unseen pages and shows live import status in place', { skip: process.env.STREAM_SCREENING_BROWSER !== '1' }, async t => {
  const { chromium } = await import('playwright');
  const account = '/users/1234';
  const source = Array.from({ length: 123 }, (_, i) => ({
    uri: '/videos/' + (i + 1), name: 'Film ' + String(i + 1).padStart(3, '0'), duration: 60, user: { uri: account },
    download: i === 122 ? [] : [{ type: 'video/mp4', quality: 'source', size: 10000 }]
  }));
  let reads = 0;
  const { store, owner, origin, cookieId } = await fixture(t, { reportFetch: async url => {
    assert.equal(new URL(url).pathname, '/me/videos');
    reads++;
    const page = Number(new URL(url).searchParams.get('page'));
    return Response.json({ data: source.slice((page - 1) * 100, page * 100), paging: { next: page === 1 ? '/next' : null } });
  } });
  store.saveProvider(owner, 'vimeo', 'connection', { account, token: 'test', name: 'Studio' });
  const browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium' });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await context.addCookies([{ name: 'stream_setup', value: cookieId, url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const url = origin + '/setup/vimeo';
  await page.goto(url);
  const toggle = page.locator('[data-bulk]');
  await toggle.waitFor();
  await page.evaluate(() => { window.libraryDocument = true; });
  await toggle.click();
  assert.equal(await toggle.textContent(), 'Clear Selection');
  assert.match(await page.locator('output').textContent(), /122 videos selected/);
  await page.getByRole('checkbox', { name: 'Film 001' }).uncheck();
  assert.equal(await toggle.textContent(), 'Select All');
  for (const count of [100, 123]) {
    await page.locator('[data-more]').scrollIntoViewIfNeeded();
    await page.waitForFunction(n => document.querySelectorAll('.library-item').length >= n, count);
  }
  assert.ok(await page.getByRole('checkbox', { name: 'Film 122' }).isChecked());
  assert.ok(await page.getByRole('checkbox', { name: 'Film 123' }).isDisabled());
  await toggle.click();
  await toggle.click();
  assert.match(await page.locator('output').textContent(), /0 videos selected/);
  await page.getByRole('checkbox', { name: 'Film 122' }).check();
  assert.equal(await page.evaluate(() => window.libraryDocument), true);
  await page.getByRole('button', { name: 'Review selection' }).click();
  await page.getByRole('button', { name: 'Import 1 video', exact: true }).waitFor();
  assert.equal(reads, 2);
  await page.getByRole('link', { name: 'Back to video selection' }).click();
  const previousBatch = store.vimeoIndex(owner, account).batch;
  await page.reload();
  await page.waitForFunction(previous => {
    const library = document.querySelector('[data-library]');
    return library && library.dataset.batch !== previous && library.querySelector('output').textContent.includes('1 video selected');
  }, previousBatch);
  assert.equal(reads, 4);
  const { batch } = store.vimeoIndex(owner, account);
  const selected = store.vimeoList(owner, batch, account, 1);
  assert.ok(store.vimeoQueueSelection(owner, batch, account, bucket, rights, 1, 10000, selected.selectionVersion));
  const job = store.vimeoClaim();
  assert.equal(job.source, '122');
  await page.goto(url);
  const activity = page.locator('[data-activity]');
  await activity.getByText('Importing · Film 122').waitFor();
  assert.equal(await activity.locator('.import-spinner').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.evaluate(() => { window.libraryDocument = true; });
  store.vimeoRelease(job.id, job.lease, 'queued', 5000);
  await page.waitForFunction(() => document.querySelector('[data-activity] progress')?.value === 5000);
  const last = store.vimeoClaim();
  store.vimeoRelease(last.id, last.lease, 'ready', 10000);
  await page.waitForFunction(() => document.querySelector('[data-activity]')?.innerHTML === '');
  assert.equal(await page.evaluate(() => window.libraryDocument), true);
  assert.equal(reads, 4);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
