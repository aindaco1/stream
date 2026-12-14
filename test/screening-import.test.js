import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { createBrowserKey, signBrowserChallenge } from '@dustwave/worker-core/browser-proof';
import { createSetup } from '../src/setup.js';
import { openSetupStore } from '../src/setup-store.js';
import { renderSettingsPage } from '../src/setup-view.js';
import { makeServer } from '../src/server.js';
import { createPublicFilms } from '../src/public-films.js';
import { createFileSource, createR2Source } from '../src/source.js';
import { openFilm } from '../src/media.js';
import { vimeoRunner } from '../src/vimeo-import.js';
import { cloudflareReport, periodEstimate, storageEstimate } from '../src/storage-billing.js';
import { refreshDueReports } from '../src/cloudflare-reporting.js';
import { filmUploadBucket } from './fixtures/film-upload-r2.js';
import { createScreeningLink } from '../src/screening-links.js';
import { sampleScreening } from './fixtures/screening-progress.js';

const sourceFile = new URL('../public/market-street-excerpt.mp4', import.meta.url);
const screeningCookie = response => response.headers.get('set-cookie').split(';')[0];
// Act like one enrolled browser, reading credentials only from verified pages.
// Raw fetch remains available for cookie-only and malformed request checks.
async function screeningClient(base) {
  const { publicKey, privateKey } = await createBrowserKey();
  const starts = new Map();
  const media = new Map();
  const headers = Cookie => ({ Origin: new URL(base).origin, Cookie });
  const submit = (url, cookie, body) => fetch(url, {method:'POST', headers:headers(cookie), body, redirect:'manual'});
  async function page(path, cookie, follow = false) {
    const url = base + path;
    const landing = await fetch(url, {headers:headers(cookie), redirect:'manual'});
    const challenge = /name="challenge" value="([^"]+)"/.exec(await landing.clone().text())?.[1];
    if (!challenge) return landing;
    const signature = await signBrowserChallenge(privateKey, challenge);
    const result = await submit(url, cookie, new URLSearchParams({challenge, signature}));
    if (follow && result.status === 303) return page(new URL(result.headers.get('location'), url).href.slice(base.length), cookie);
    const content = await result.clone().text();
    const start = /name="startKey" value="([^"]+)"/.exec(content)?.[1];
    if (start) starts.set(cookie, start);
    const directory = /data-media="([^"]+)"/.exec(content)?.[1];
    if (directory) media.set(cookie, directory);
    return result;
  }
  return {
    publicKey,
    sign: challenge => signBrowserChallenge(privateKey, challenge),
    async get(path, cookie, follow) {
      if (!path || path.endsWith('/')) return page(path, cookie, follow);
      const directory = path.slice(0, path.lastIndexOf('/') + 1);
      if (!media.has(cookie)) await page(directory, cookie);
      return fetch(base + directory + (media.get(cookie) || '') + path.slice(directory.length), {headers:headers(cookie)});
    },
    async post(action, fields, cookie = '') {
      const body = new URLSearchParams(fields);
      if (['unlock','invite','verify'].includes(action)) body.set('publicKey', publicKey);
      if (action === 'start') {
        if (!starts.has(cookie)) await page('', cookie);
        body.set('startKey', starts.get(cookie) || '');
      }
      return submit(base + action, cookie, body);
    }
  };
}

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
  return { setup, store, owner, origin, listen, session, cookieId, directory };
}
test('a filmmaker can upload directly when Vimeo authorization is unavailable', async t => {
  const { origin, cookieId } = await fixture(t);
  const headers = {cookie: 'stream_setup=' + cookieId};
  const page = await fetch(origin + '/setup/vimeo', { headers });
  assert.equal(page.status, 200);
  const text = await page.text();
  assert.match(text, /download your film from Vimeo/);
  assert.match(text, /href="\/setup\/dashboard\/new">Add a film/);
  assert.doesNotMatch(text, /Connect your Vimeo account|>Connect Vimeo<|\b(pilot|beta)\b/i);
  assert.equal((await fetch(origin + '/setup/dashboard/new', { headers })).status, 200);
});

test('screening links created before watermarks remain playable and unmarked', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'screening-upgrade-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const old = openSetupStore(directory);
  const owner = 'Press', id = 'f-' + randomUUID();
  old.signIn(old.invite(owner));
  old.saveBucket(owner, bucket);
  const sourceFor = () => createFileSource(sourceFile);
  const cut = await openFilm(sourceFor(), { previewSeconds: 0 });
  const { revision, duration } = cut;
  cut.close();
  old.saveFilm(owner, bucket, { id, title: 'Film', revision, duration, objectKey: 'film.mp4', rights });
  const invited = old.createScreener(owner, id, revision, { label: 'Jury', emails: ['guest@example.test'], password: null,
    deadline: Date.now() + 7 * 86400000, allowance: null, individual: true });
  const code = old.screeningChallenge(invited, 'browser', 'guest@example.test');
  old.verifyScreeningDevice(invited, 'browser', code);
  old.admitScreening(invited, 'browser');
  const admission = old.screeningAccess(invited, 'browser').session;
  old.createScreener(owner, id, revision, { label: 'Press', emails: [], password: null,
    deadline: Date.now() + 86400000, allowance: null, individual: false });
  const [{token}] = old.screeningLinks(owner, id);
  old.close();
  const db = new DatabaseSync(join(directory, 'setup.sqlite'));
  const tomorrow = Date.now() + 86400000;
  db.prepare('UPDATE screening_devices SET verifiedUntil=?,admittedUntil=? WHERE link=?').run(tomorrow,tomorrow,invited);
  db.exec(`ALTER TABLE screening_links DROP COLUMN watermark;
    ALTER TABLE screening_devices DROP COLUMN sharing;
    ALTER TABLE screening_devices DROP COLUMN counted;
    ALTER TABLE screening_versions DROP COLUMN duration;
    DROP TABLE screening_progress;`);
  db.close();
  const store = openSetupStore(directory);
  t.after(() => store.close());
  const link = store.screeningLink(token);
  assert.equal(link.watermark, 0);
  assert.ok(store.verifyScreeningDevice(link.id, 'device', ''));
  assert.ok(store.admitScreening(link.id, 'device'));
  assert.equal(store.screeningAccess(link.id, 'device').sharing, false);
  assert.equal(store.screeningAccess(link.id, 'device').watermarkCode, undefined);
  assert.equal(store.screenerVersion(owner, id, revision).duration, null);
  const catalog = createPublicFilms({store, sourceFor, env:{}});
  const media = await catalog.openScreener(owner, id, revision);
  media.close();
  assert.equal(store.screenerVersion(owner, id, revision).duration, duration);
  store.admitScreening(invited, 'browser');
  const resumed = store.screeningAccess(invited, 'browser');
  assert.ok(resumed.renewCookie);
  t.mock.method(Date, 'now', () => tomorrow + 1);
  assert.equal(store.screeningAccess(invited, 'browser').session, admission);
  assert.equal(resumed.sharing, false, 'a pre-upgrade session keeps its original terms');
  store.finishScreening(invited, 'browser', resumed.session);
  assert.ok(store.admitScreening(invited, 'browser'));
  assert.equal(store.screeningAccess(invited, 'browser').sharing, true);
});
async function resumeInBrowser(page, link, url) {
  const video = page.locator('video');
  const paused = await video.evaluate(el => {
    el.pause();
    return { position: el.currentTime, session: el.dataset.session };
  });
  const [cookie] = await page.context().cookies(url);
  assert.ok(Math.abs(cookie.expires * 1000 - link.deadline) < 2000);
  // A second profile with the full cookie jar lacks the non-exportable key.
  const copy = await page.context().browser().newContext();
  try {
    await copy.addCookies(await page.context().cookies());
    const other = await copy.newPage();
    await other.goto(url);
    await other.getByRole('alert').waitFor({timeout:5000});
    assert.equal(await other.locator('video, [name=startKey], [name=deletionKey]').count(), 0);
  } finally {
    await copy.close();
  }
  await page.goto('about:blank');
  await page.clock.setFixedTime(new Date(Date.now() + 2 * 86400000));
  await page.goto(url);
  async function checkResume() {
    assert.equal(await video.getAttribute('data-session'), paused.session);
    const resumed = await video.evaluate(async el => {
      await el.play();
      el.pause();
      return el.currentTime;
    });
    assert.ok(Math.abs(resumed - paused.position) < 0.5, `resumed at ${resumed} instead of ${paused.position}`);
  }
  await checkResume();
  const reload = await page.reload();
  assert.equal(reload.request().method(), 'GET', 'reload fetches a fresh challenge');
  await checkResume();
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
  assert.equal((await submit({ action:'create', label:'Review', watermark:'custom', days:7 })).status, 422);
  for (const emails of [',,', 'valid@example.test, bad', Array.from({length:101},(_,i)=>'person'+i+'@example.test').join(' ')])
    assert.equal((await submit({ action:'create', label:'Review', emails, days:7 })).status, 422);
  assert.deepEqual(store.screeningLinks(owner, id), []);
  assert.equal(
    (await submit({ action: 'create', label: 'Press', password: 'film pass', days: 7, limit: 1 })).status,
    303
  );
  const [link] = store.screeningLinks(owner, id);
  assert.equal(link.watermarkCode, undefined);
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
  let device = screeningCookie(land);
  const client = await screeningClient(url);
  const post = (name, fields = {}) => client.post(name, fields, device);
  assert.equal((await fetch(url + 'index.m3u8', { headers: { Cookie: device } })).status, 410);
  assert.equal((await post('unlock', [['password','film pass'],['password','wrong']])).status, 400);
  assert.equal((await fetch(url + 'unlock', {method:'POST', headers:{Origin:viewer, Cookie:device},
    body:'password=film+pass'})).status, 415);
  assert.equal((await post('unlock', { password: 'wrong' })).status, 403);
  const unlocked = await post('unlock', { password: 'film pass' });
  assert.equal(unlocked.status, 303);
  device = screeningCookie(unlocked);
  assert.notEqual(device, screeningCookie(land));
  const headers = {Cookie:device, Origin:viewer};
  const landing = async () => {
    const html = await (await fetch(url, {headers})).text();
    assert.doesNotMatch(html, /Festival cut|startKey|data-session|data-media|deletionKey/);
    return /name="challenge" value="([^"]+)"/.exec(html)[1];
  };
  const attempt = fields => fetch(url, {method:'POST', headers, body:new URLSearchParams(fields)});
  const challenge = await landing();
  const another = await screeningClient(url);
  assert.equal((await attempt({challenge, signature:await another.sign(challenge)})).status, 403);
  const proof = {challenge, signature:await client.sign(challenge)};
  assert.equal((await attempt(proof)).status, 200);
  assert.equal((await attempt(proof)).status, 403, 'a proof can only be used once');
  const expired = await landing();
  const signature = await client.sign(expired);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 121000);
  try { assert.equal((await attempt({challenge:expired, signature})).status,403); }
  finally { clock.mock.restore(); }
  const start = await fetch(url + 'start', {method:'POST', headers, body:new URLSearchParams(), redirect:'manual'});
  assert.equal(start.status, 403);
  assert.doesNotMatch(await (await client.get('', device)).text(), /watermark/i);
  assert.deepEqual(
    await Promise.all([post('start'), post('start')]).then((xs) => xs.map((x) => x.status)),
    [303, 303]
  );
  assert.match(await (await client.get('', device)).text(), /Festival cut/);
  assert.ok(store.restoreTitle(owner, id));
  assert.equal(store.setFilmInfo(owner, id, {}, 'Festival premiere'), true);
  assert.match(await (await client.get('', device)).text(), /Festival premiere/);
  const media = name => client.get(name, device);
  // A valid password and a new key can open the link, but cannot take over
  // another browser’s single admission, even when it supplies that cookie.
  const otherGrant = await another.post('unlock', {password:'film pass'}, device);
  assert.equal(otherGrant.status,303);
  const otherCookie = screeningCookie(otherGrant);
  assert.equal((await another.post('start', {}, otherCookie)).status,403);
  assert.equal((await another.get('key', otherCookie)).status,410);
  const edited = device.slice(0, -1) + (device.endsWith('a') ? 'b' : 'a');
  await landing();
  for (const Cookie of [device, screeningCookie(land), edited, device + '; ' + edited]) {
    for (const path of ['index.m3u8','key','0.ts'])
      assert.equal((await fetch(url + path, {headers:{Cookie}})).status,410);
  }
  assert.match(await (await media('index.m3u8')).text(), /#EXT-X-KEY/);
  assert.equal((await (await media('key')).arrayBuffer()).byteLength, 16);
  assert.ok((await (await media('0.ts')).arrayBuffer()).byteLength > 188);
  if (process.env.STREAM_SCREENING_BROWSER === '1') {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium' });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await submit({ action: 'create', label: 'Browser screening', password: 'second pass', days: 7, limit: 1, watermark: 'on' });
      const separate = store.screeningLinks(owner, id).find((entry) => entry.label === 'Browser screening');
      const admin = await browser.newPage();
      admin.setDefaultTimeout(8000);
      await admin.context().addCookies([{name:'stream_setup',value:cookieId,url:origin}]);
      await admin.goto(origin+'/setup/dashboard?tab=screeners&film='+id+'#'+id);
      const card = admin.getByRole('article',{name:'Browser screening'});
      const figures = card.locator('.metric-strip dd');
      assert.deepEqual(await figures.allTextContents(),['0','0','0','—']);
      await page.goto(viewer + '/s/' + separate.token + '/');
      await page.getByLabel('Password').fill('second pass');
      await page.getByRole('button', { name: 'Open screening' }).click();
      await page.getByText(/A watermark will appear/).waitFor();
      await page.getByRole('button', { name: 'Play film' }).click();
      await page.locator('video').evaluate((el) => el.play());
      await page.waitForFunction(() => document.querySelector('video')?.currentTime > 1.1);
      assert.ok(await page.locator('video').evaluate((el) => el.clientWidth <= innerWidth));
      const report = page.waitForResponse('**/progress');
      await page.locator('video').evaluate((el) => el.pause());
      assert.equal((await report).status(),204);
      await resumeInBrowser(page, separate, page.url());
      await admin.bringToFront();
      await admin.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await card.getByText(/\d+ sec/).waitFor();
      assert.deepEqual((await figures.allTextContents()).slice(0,3),['1','1','1']);
      assert.equal(await card.locator('[data-guest-progress]').count(),0);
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
  assert.equal((await submit({action:'create', label:'Selection jury', days:3, limit:1, password:'jury pass', watermark:'on', version:program.version})).status, 303);
  const [link] = store.screeningLinks(owner, program.id);
  assert.match(link.watermarkCode, /^S[A-Z0-9]{7}$/);
  assert.ok((await (await fetch(manager, {headers:{Cookie:cookie}})).text()).includes(link.watermarkCode));
  const updated = store.saveProgram(owner, program.id, {...program, title:'Changed lineup', members:[members[2],members[1]]}, program.version);
  assert.equal((await submit({action:'create', label:'Old form', days:3, version:program.version})).status, 409);
  assert.ok(store.setFilmPublication(owner, members[1].filmId, false, { archive: true }));
  assert.equal((await submit({action:'create', label:'Archived member', days:3, version:updated.version})).status, 422);
  assert.match(await (await fetch(manager, {headers:{Cookie:cookie}})).text(), /Restore or remove archived films/);
  const catalog = createPublicFilms({store, sourceFor, env:{}});
  const marks = [];
  const openScreener = async (...args) => {
    const film = await catalog.openScreener(...args);
    return { ...film, segment(index, options) {
      marks.push(options.watermark);
      return film.segment(index, options);
    }};
  };
  const server = await makeServer(null, {catalog: {...catalog, openScreener}, screenerStore:store});
  const viewer = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = viewer + '/s/' + link.token + '/';
  async function openDevice() {
    const landing = await fetch(url);
    assert.doesNotMatch(await landing.text(), /Jury lineup|First feature|Welcome/);
    let device = screeningCookie(landing);
    const client = await screeningClient(url);
    const get = path => client.get(path, device);
    const post = async (path, fields = {}) => {
      const response = await client.post(path, fields, device);
      if (response.headers.has('set-cookie')) device = screeningCookie(response);
      return response;
    };
    return {get, post};
  }
  const {get, post} = await openDevice();
  assert.equal((await get('item/0/key')).status, 410);
  assert.equal((await post('unlock', {password:'jury pass'})).status, 303);
  assert.match(await (await get('')).text(), /Jury lineup.*Everyone using this link sees the same code/);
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
    assert.equal((await post(path + 'finish', {session:'stale'})).status, 410);
    assert.equal((await post(path + 'progress', {session:admission, ended:'1', report:'{}'})).status, 204);
  }
  assert.equal(new Set(keys).size, titles.length);
  assert.deepEqual(marks, titles.map(() => link.watermarkCode));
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
      const blocked = [];
      await page.route('**/audience.js', route => {
        blocked.push('script');
        return route.abort('blockedbyclient');
      }, {times:3}); // Both members and the first resume. The reload tests blocked reports.
      await page.context().route('**/progress', route => {
        blocked.push('report');
        return route.abort('blockedbyclient');
      });
      await page.goto(viewer + '/s/' + newLink.token + '/');
      await page.getByRole('button', {name:'Open screening'}).click();
      await page.getByRole('button', {name:'Play program'}).click();
      await page.getByText('1 of 2 · Second feature', {exact:true}).waitFor();
      const video = page.locator('video');
      await video.evaluate(el => el.play());
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0.25);
      await video.evaluate(el => { el.currentTime = el.duration - 0.4; });
      await page.getByText('2 of 2 · First feature', {exact:true}).waitFor();
      await video.evaluate(el => el.play());
      await page.waitForFunction(() => document.querySelector('video').currentTime > 1.1);
      await resumeInBrowser(page, newLink, viewer + '/s/' + newLink.token + '/');
      assert.match(page.url(), /\/item\/1\/$/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await video.evaluate(el => el.play());
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0.25);
      const finish = page.waitForRequest('**/finish');
      await video.evaluate(el => { el.currentTime = el.duration - 0.4; });
      assert.deepEqual([...new URLSearchParams((await finish).postData()).keys()], ['session']);
      await page.getByRole('link', {name:'Return to screening'}).click();
      await page.getByText(/0 screenings remaining/).waitFor();
      assert.equal(blocked[0], 'script');
      assert.ok(blocked.includes('report'));
      const current = store.screeningLinks(owner,program.id).find(row => row.id === newLink.id);
      assert.equal(current.aggregate.admissions,1);
      assert.equal(current.aggregate.starts,0);
    } finally {
      await browser.close();
    }
  }
  assert.equal((await submit({action:'revoke', link:link.id})).status, 303);
  assert.equal((await get('')).status, 410);
});
test('only the filmmaker can reveal a saved screening password, until revocation or expiry', async t => {
  const {store, owner, origin, session, cookieId, directory} = await fixture(t);
  const db = new DatabaseSync(join(directory, 'setup.sqlite'));
  t.after(() => db.close());
  const film = {id:'f-'+randomUUID(),title:'Festival',objectKey:'test.mp4',duration:60,revision:'cut',rights};
  store.saveFilm(owner,bucket,film);
  const password = '  Festival <night> & "día"  ';
  const create = (label, password) => createScreeningLink(store,owner,film,{label,days:1,password});
  const id = await create('Press',password);
  const {token,deadline} = store.screeningLinks(owner,film.id)[0];
  const manager = origin+'/setup/screeners/'+film.id;
  const headers = {Cookie:'stream_setup='+cookieId, Origin:origin};
  const reveal = (link, overrides = {}, csrf = session.csrf) => fetch(manager, {
    method:'POST', headers:{...headers,...overrides}, redirect:'manual',
    body:new URLSearchParams({csrf,action:'reveal-password',link})
  });
  const dashboard = async () => (await fetch(manager,{headers})).text();
  const html = await dashboard();
  assert.match(html,/data-show-password/);
  assert.doesNotMatch(html, /Festival (?:<|&lt;)night/);
  assert.ok(!JSON.stringify(store.screeningLinks(owner,film.id)).includes('night'));
  assert.ok(!JSON.stringify(store.screeningLink(token)).includes('night'));
  const sealed = link => db.prepare('SELECT value FROM screening_passwords WHERE link=?').get(link)?.value;
  assert.ok(sealed(id) && !Buffer.from(sealed(id)).includes('night'));
  assert.equal((await reveal(id,{Cookie:''})).status,401);
  assert.equal((await reveal(id,{Origin:'https://other.example'})).status,403);
  assert.equal((await reveal(id,{},'invalid')).status,403);
  assert.equal(store.screeningPassword('Other',film.id,id),null);
  assert.equal(store.screeningPassword(owner,'f-'+randomUUID(),id),null);
  const open = await create('Open','');
  assert.equal(sealed(open),undefined);
  assert.equal((await reveal(open)).status,404);
  const result = await reveal(id);
  assert.equal(result.status,200);
  assert.match(result.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await result.json(),{password});
  assert.ok(store.manageScreener(owner,film.id,id,'pause'));
  assert.deepEqual(await (await reveal(id)).json(),{password});

  const older = await create('Previous','Old password');
  db.prepare('UPDATE screening_passwords SET value=? WHERE link=?').run(sealed(id),older);
  assert.equal((await reveal(older)).status,404, 'encrypted copies are bound to their own link');
  db.prepare('DELETE FROM screening_passwords WHERE link=?').run(older);
  assert.match(await dashboard(), /older link’s password can’t be shown/);
  assert.equal((await reveal(older)).status,404);
  assert.ok(store.manageScreener(owner,film.id,id,'revoke'));
  assert.equal(sealed(id),undefined);
  assert.equal((await reveal(id)).status,404);
  const expiry = await create('Short run','Close this one');
  t.mock.method(Date, 'now', () => deadline + 60000);
  assert.equal(store.screeningPassword(owner,film.id,expiry),null);
  assert.ok(store.screeningCleanupDue());
  store.pruneScreeningDevices();
  assert.equal(sealed(expiry),undefined);
  assert.equal(store.screeningCleanupDue(),false);
});
test('open and password links report only their own aggregate activity for films and saved programs', async t => {
  const {store, owner, origin, listen, session, cookieId} = await fixture(t);
  const films = ['North', 'South'].map(title => {
    const film = {id:'f-'+randomUUID(),title,objectKey:title+'.mp4',duration:100,revision:'cut',rights};
    store.saveFilm(owner,bucket,film);
    return film;
  });
  const resume = [];
  const draft = store.createProgram(owner);
  const program = store.saveProgram(owner,draft.id,{...draft, title:'Compass', rights,
    members:films.map(f => ({role:'film',filmId:f.id}))},draft.version);
  const server = await makeServer(null,{screenerStore:store});
  const viewer = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  for (const entry of [films[0], program]) {
    const links = () => store.screeningLinks(owner,entry.id);
    const first = [];
    for (const password of ['', 'shared']) {
      const id = await createScreeningLink(store,owner,entry,{label:'Open house',days:60,password});
      const [link] = links();
      assert.equal(link.id,id);
      assert.equal(store.screeningPassword(owner,entry.id,id),password || null);
      const url = viewer+'/s/'+link.token+'/';
      const landing = await fetch(url);
      const headers = {Cookie:screeningCookie(landing), Origin:viewer};
      const client = await screeningClient(url);
      const post = (action, fields = {}) => client.post(action, fields, headers.Cookie);
      if (password) assert.equal((await post('unlock',{password:'incorrect'})).status,403);
      const unlocked = await post('unlock',{password});
      assert.equal(unlocked.status,303);
      headers.Cookie = screeningCookie(unlocked);
      const notice = await (await client.get('',headers.Cookie)).text();
      assert.match(notice,/viewing totals/);
      assert.doesNotMatch(notice,/Delete my progress|name="email"/);
      assert.equal((await post('start')).status,303);
      assert.equal((await post('start')).status,303);
      const device = headers.Cookie.split('=')[1];
      const access = store.screeningAccess(id,device,true);
      assert.equal(access.deletionKey,undefined);
      const group = () => links().find(row => row.id === id).aggregate;
      assert.equal(group().visits,1);
      assert.equal(group().admissions,1);
      assert.equal(group().starts,0);
      const report = (seq,covered,extra={}) => JSON.stringify({seq,duration:100,seconds:covered,covered,
        bins:[0],failed:false,startup:250,stalls:0,...extra});
      const send = (data,i=0) => post(entry.members ? 'item/'+i+'/progress':'progress',{session:access.session,report:data});
      await send(report(1,0,{startup:null,failed:true}));
      await send(report(2,50,{duration:60}));
      assert.equal(group().starts,0);
      await send(report(3,24));
      await send(report(4,93));
      await send(report(4,95));
      await send(report(2,100));
      await send(report(5,20));
      await send(report(6,96));
      if (entry.members) await send(report(1,30),1);
      const current = group();
      assert.equal(current.starts,1);
      assert.equal(current.seconds,entry.members ? 126 : 96);
      assert.deepEqual(current.films.map(f=>f.complete),entry.members ? [1,0] : [1]);
      assert.deepEqual(links()[0].guests,[]);
      assert.deepEqual(store.screeningLinks('Someone else',entry.id),[]);
      const response = await fetch(origin+'/setup/dashboard?tab=screeners&film='+entry.id,
        {headers:{Cookie:'stream_setup='+cookieId,'X-Stream-Analytics':session.csrf}});
      const html = await response.text();
      assert.match(html,/data-group-progress=.*Link visits.*Starts.*100%/s);
      assert.doesNotMatch(html,/\/s\/|data-guest-progress|@/);
      assert.ok(!html.includes(id) && !html.includes(access.session));
      first.push(current);
      resume.push(async () => {
        assert.equal((await post('start')).status,303);
        assert.equal(store.screeningAccess(id,device).session,access.session);
        assert.equal((await send(report(7,99))).status,204);
        if (entry.members) await send(report(2,91),1);
        const updated = group();
        assert.equal(updated.admissions,1);
        assert.equal(updated.starts,1);
        assert.equal(updated.seconds,entry.members ? 190 : 99);
        assert.deepEqual(updated.films.map(f=>f.complete),entry.members ? [1,1] : [1]);
      });
      assert.deepEqual(links().at(-1).aggregate,first[0]);
    }
    const [link] = links();
    const key = entry.members ? entry.id+'/'+films[0].id : entry.id;
    const stats = store.audienceReport(owner,key,link.revision,'screener',30);
    assert.equal(stats.starts,2);
    assert.equal(stats.seconds,192);
    assert.equal(stats.complete,2);
    assert.deepEqual(stats.bins,{});
    if (!entry.members) assert.equal(stats.visits,2);
  }
  const future = Date.now()+9*86400000;
  t.mock.method(Date,'now',()=>future);
  store.pruneScreeningDevices();
  store.pruneAudience();
  assert.equal(store.audienceReport(owner,films[0].id,'cut','screener',30).starts,2);
  assert.equal(store.audienceReport(owner,films[0].id,'cut','screener',7).starts,0);
  assert.equal(store.screeningLinks(owner,program.id)[0].aggregate.starts,1);
  for (const play of resume) await play();
  const resumed = store.audienceReport(owner,films[0].id,'cut','screener',30);
  assert.equal(resumed.starts,2);
  assert.equal(resumed.seconds,198);
  assert.equal(resumed.complete,2);
});

test('open starts unlock retention separately and never release a small invited group', async t => {
  const {store,owner} = await fixture(t);
  const film = {id:'f-'+randomUUID(),title:'Dawn',revision:'cut',duration:100,rights};
  store.saveFilm(owner,bucket,film);
  const link = await createScreeningLink(store,owner,film,{label:'Community',days:30});
  const stats = () => store.audienceReport(owner,film.id,film.revision,'screener',30);
  const raw = JSON.stringify({seq:1,duration:100,seconds:5,covered:5,bins:[0],stalls:0,failed:false,startup:80});
  store.recordAudience(owner,film.id,film.revision,'screener',randomUUID(),raw,'invited');
  for (let i=1; i<=10; i++) {
    const device = randomUUID();
    store.verifyScreeningDevice(link,device,'');
    store.admitScreening(link,device);
    const {session} = store.screeningAccess(link,device);
    store.recordAudience(owner,film.id,film.revision,'screener',session,raw,null,
      {link,device,film:film.id,revision:film.revision});
    assert.equal(stats().starts,i);
    assert.deepEqual(stats().bins,i===10 ? {0:10} : {});
  }
  const now = Date.now();
  t.mock.method(Date,'now',()=>now+86400000);
  assert.equal(stats().starts,10);
  t.mock.method(Date,'now',()=>now+10*86400000);
  store.pruneAudience();
  assert.equal(stats().starts,10);
  assert.deepEqual(stats().bins,{0:10});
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
    watermark: true,
    password: null
  });
  const [card] = store.screeningLinks(owner, id);
  assert.equal(card.guests[1].granted, false);
  assert.equal(card.watermarkCode, undefined);
  assert.equal(new Set(card.guests.map(g => g.watermarkCode)).size, 2);
  assert.deepEqual(store.screeningLinks('someone else', id), []);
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
    const mark = card.guests.find(guest => guest.email === email).watermarkCode;
    assert.match(mark, /^S[A-Z0-9]{7}$/);
    assert.equal(store.screeningAccess(link, device).watermarkCode, mark);
  }
  const retry = store.screeningChallenge(link, 'three', 'a@example.com');
  assert.ok(store.verifyScreeningDevice(link, 'three', retry));
  assert.equal(store.screeningAccess(link, 'three').watermarkCode, card.guests[0].watermarkCode);
  store.manageScreener(owner, id, link, 'remove', 'a@example.com');
  assert.deepEqual(store.screeningLinks(owner, id)[0].guests, [{...card.guests[1], granted:true}]);
  assert.equal(store.screeningAccess(link, 'one'), null);
  assert.ok(store.screeningAccess(link, 'two').session);
});
test('verified invitations always report playback and deleting progress ends all sessions for that guest', async t => {
  const { store, owner, origin, cookieId, session, listen } = await fixture(t);
  const film = {id:'f-'+randomUUID(), revision:'cut', duration:100, title:'Press cut', rights};
  store.saveFilm(owner, bucket, film);
  const email = 'press@example.test';
  const id = await createScreeningLink(store, owner, film, {label:'Press', days:60, limit:4,
    emails:'press@EXAMPLE.test,  press@example.test\nsecond@example.test jury@example.test'});
  const links = () => store.screeningLinks(owner,film.id);
  const refresh = (csrf, cookie=cookieId) => fetch(origin + '/setup/dashboard?tab=screeners&film=' + film.id,
    {headers:{Cookie:'stream_setup='+cookie,'X-Stream-Analytics':csrf}});
  const [link] = links();
  assert.deepEqual(link.guests.map(g=>g.email), ['jury@example.test', email, 'second@example.test']);
  const guest = () => links()[0].guests.find(g=>g.email===email);
  const progress = () => guest().progress;
  const verify = device => {
    const code = store.screeningChallenge(id, device, email);
    assert.ok(store.verifyScreeningDevice(id, device, code, false, device, client.publicKey));
  };
  const server = await makeServer(null,{screenerStore:store});
  const viewer = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = viewer + '/s/' + link.token + '/';
  const device = 'a'.repeat(43);
  const client = await screeningClient(url);
  const post = (action, fields) => client.post(action, fields, 'stream_screen=' + device);
  const ready = () => client.get('', 'stream_screen=' + device).then(r=>r.text());
  assert.doesNotMatch(await ready(),/name="share"/);
  verify(device);
  assert.doesNotMatch(await (await refresh(session.csrf)).text(),/Playback unconfirmed/);
  const notice = await ready();
  assert.match(notice, /the filmmaker will see your email.*30 days.*Privacy policy/);
  assert.match(notice, /Play film and share progress/);
  assert.doesNotMatch(notice, /type="checkbox"|name="share"/);
  assert.equal(progress(),undefined);
  const access = () => store.screeningAccess(id,device,true);
  const send = (seq,covered,fields={}) => post('progress',{session:access().session,
    report:JSON.stringify({seq,covered,seconds:covered,duration:100,startup:0,failed:false,stalls:0,bins:[],...fields})});
  assert.equal((await post('start',{})).status,303);
  assert.equal(access().sharing,true);
  await post('start',{share:'off'});
  assert.equal(access().sharing,true);
  assert.equal(access().remaining,3);
  assert.match(await (await refresh(session.csrf)).text(),/Access granted · Playback unconfirmed/);
  await send(1,0);
  await send(2,60,{startup:null,failed:true});
  await send(3,60,{duration:75});
  assert.equal(progress(),undefined);
  await send(4,37);
  const first = progress();
  assert.equal(first.starts,1);
  assert.equal(first.films[0].covered,37);
  await send(4,99);
  await send(3,98);
  await send(5,37);
  assert.deepEqual(progress(),first,'duplicate, stale and idle reports leave the date and coverage alone');
  await send(6,70);
  assert.equal(progress().films[0].covered,70);
  assert.equal((await refresh('wrong')).status,401);
  const other = store.signIn(store.invite('Other owner'));
  assert.doesNotMatch(await (await refresh(store.session(other).csrf,other)).text(),/70% watched/);
  const html = await (await refresh(session.csrf)).text();
  assert.match(html,/70% watched/);
  assert.doesNotMatch(html, /press@example|stream_screen|\/s\/|Playback unconfirmed/);
  assert.equal(store.audienceReport(owner,film.id,film.revision,'screener',30).starts,0);
  verify('second');
  assert.ok(store.admitScreening(id,'second'));
  const another = store.screeningAccess(id,'second',true).deletionKey;
  assert.equal((await post('forget',{deletionKey:another,confirm:'delete'})).status,410);
  const {session:pending, deletionKey} = access();
  store.manageScreener(owner,film.id,id,'pause');
  assert.equal((await post('progress',{session:pending,report:'{}'})).status,410);
  assert.equal(progress().films[0].covered,70);
  assert.equal((await post('forget',{deletionKey})).status,400);
  assert.equal(progress().films[0].covered,70);
  assert.equal((await post('forget',{deletionKey,confirm:'delete'})).status,303);
  store.manageScreener(owner,film.id,id,'resume');
  assert.equal(access().session,null);
  assert.equal(store.screeningAccess(id,'second').session,null);
  assert.equal(access().remaining,2);
  assert.equal((await post('progress',{session:pending,report:'{}'})).status,410);
  assert.equal(progress(),undefined);
  assert.match(await (await refresh(session.csrf)).text(),/No viewing activity/);
  assert.doesNotMatch(await (await refresh(session.csrf)).text(),/Playback unconfirmed/);
  assert.equal((await post('start',{share:'off'})).status,303);
  assert.equal(access().remaining,1);
  assert.equal((await post('forget',{deletionKey,confirm:'delete'})).status,410);
  await send(1,12);
  assert.equal(progress().films[0].covered,12);
  assert.equal(guest().granted, true);
  const unfinished = access().session;
  const tomorrow = Date.now()+25*3600000;
  t.mock.method(Date,'now',()=>tomorrow);
  assert.equal(guest().granted, true);
  verify(device);
  assert.equal(access().session, unfinished, 'verifying again preserves the unfinished screening');
  assert.equal(access().remaining, 1);
  assert.equal(progress().films[0].covered,12);
});

test('shared program progress follows the saved cut, counts one start per lineup and expires', async t => {
  const { store, owner } = await fixture(t);
  const members = ['Opening','One <cut>','Two','Closing'].map((title,i) => {
    const filmId = 'f-'+randomUUID();
    store.saveFilm(owner,bucket,{id:filmId,title,revision:'v1',objectKey:i+'.mp4',duration:100,rights});
    return {filmId,role:['opening','film','film','closing'][i]};
  });
  const draft = store.createProgram(owner);
  const program = store.saveProgram(owner,draft.id,{...draft,title:'Shorts',members,rights},draft.version);
  const link = await sampleScreening(store,owner,program,{days:60});
  const progress = () => store.screeningLinks(owner,program.id).find(l=>l.id===link.id).guests;
  const [first, second, third] = progress();
  assert.equal(first.progress.starts,2);
  assert.deepEqual(first.progress.films.map(f=>[f.title,f.covered]),[['One <cut>',92],['Two',45]]);
  assert.equal(second.progress.starts,1);
  assert.equal(third.progress,undefined);
  store.saveProgram(owner,program.id,{...program,members:[members[2],members[1]]},program.version);
  assert.deepEqual(progress(),[first,second,third]);
  store.manageScreener(owner,program.id,link.id,'remove',first.email);
  assert.deepEqual(progress(),[second,third]);
  const another = await sampleScreening(store,owner,store.program(owner,program.id));
  assert.notEqual(another.guests[1].guest,second.guest);
  store.manageScreener(owner,program.id,another.id,'revoke');
  assert.ok(!store.screeningLinks(owner,program.id)[0].guests.some(g=>g.progress));
  assert.ok(progress()[0].progress);
  let now = Date.now() + 31*86400000;
  t.mock.method(Date,'now',()=>now);
  assert.equal(progress().length,2);
  assert.ok(!progress().some(g=>g.progress));
  assert.ok(store.screeningCleanupDue());
  store.pruneScreeningDevices();
  assert.equal(progress().length,2);
  assert.equal(store.screeningCleanupDue(),false);
  now += 30*86400000;
  assert.ok(store.screeningCleanupDue());
  store.pruneScreeningDevices();
  assert.deepEqual(progress(),[]);
  assert.equal(store.screeningCleanupDue(),false);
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
    'Storage setup and pricing FAQ', '/setup/faq#request-pricing', 'Refresh report', 'Replace reporting token', 'Disconnect reporting',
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
  const env = { STREAM_VIMEO_ENABLED:'1', VIMEO_CLIENT_ID: 'app', VIMEO_CLIENT_SECRET: 'secret' };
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
  assert.match(await (await get(origin + '/setup/dashboard')).text(), /href="\/setup\/vimeo">Import from Vimeo/);
  assert.doesNotMatch(await (await get(origin + '/')).text(), /Coming soon/);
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

test('a screening email link verifies one invited browser before Play and respects pause, resume and expiry', async t => {
  const { store, owner, listen } = await fixture(t);
  const film = { id: 'f-' + randomUUID(), title: 'Invitation only', revision: 'r1', rights, objectKey: 'private.mp4' };
  const { id } = film;
  store.saveFilm(owner, bucket, film);
  const email = 'jury@example.test', password = 'film pass';
  const link = await createScreeningLink(store, owner, film, {
    label: 'Press', emails: email, password, watermark: 'on', limit: 1, days: 1
  });
  const [{ token, deadline: expires }] = store.screeningLinks(owner, id);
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
  let cookie = screeningCookie(landing);
  const client = await screeningClient(base);
  const post = (action, data, device = cookie) => client.post(action, data, device);
  assert.doesNotMatch(await landing.text(), /name="code"|Invitation only/);
  assert.equal((await post('request', { email, password: 'wrong' })).status, 403);
  const unknown = await post('request', { email: 'other@example.test', password });
  assert.equal(unknown.status, 200);
  assert.equal(mail, undefined);
  const sent = await post('request', { email, password });
  assert.equal(sent.status, 200);
  assert.equal(await sent.text(), await unknown.text());
  assert.deepEqual(mail.to, [email]);
  const sentMail = mail;
  assert.equal((await post('request', {email, password})).status, 200);
  assert.equal(mail, sentMail, 'a repeated request leaves the first email valid');
  const magic = new URL(mail.text.match(/https?:\/\/\S+/)[0]);
  assert.equal(magic.origin + magic.pathname + magic.search, base + 'verify');
  assert.ok(mail.html.includes('href="' + magic.href + '"'));
  const code = new URLSearchParams(magic.hash.slice(1)).get('magic-link');
  assert.match(code, /^[\w-]{43}$/);
  const preview = await fetch(magic);
  assert.equal(preview.headers.get('set-cookie'), null);
  assert.match(await preview.text(), /data-exchange="magic-link"/);
  assert.equal((await post('verify', { code }, '')).status, 403);
  assert.equal((await post('verify', { code: '12345678' })).status, 403);
  const verified = await post('verify', { code });
  assert.equal(verified.status, 303);
  cookie = screeningCookie(verified);
  assert.notEqual(cookie, screeningCookie(landing));
  assert.equal((await post('verify', { code })).status, 403);
  const ready = await (await client.get('', cookie)).text();
  assert.match(ready, /1 screening remaining/);
  assert.match(ready, /filmmaker can match the code to your invitation/);
  assert.doesNotMatch(ready, /jury@example.test/);
  assert.equal((await post('start', {})).status, 303);
  store.manageScreener(owner, id, link, 'pause');
  assert.equal((await fetch(base + 'key', { headers: { Cookie: cookie } })).status, 410);
  store.manageScreener(owner, id, link, 'resume');
  assert.equal((await post('start', {})).status, 303);
  const unused = store.screeningChallenge(link, 'another browser', email);
  let now = Date.now() + 15 * 60_000;
  t.mock.method(Date, 'now', () => now);
  assert.equal(store.verifyScreeningDevice(link, 'another browser', unused), false);
  now = expires + 1;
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
  const env = { STREAM_VIMEO_ENABLED:'1', VIMEO_CLIENT_ID:'app', VIMEO_CLIENT_SECRET:'secret' };
  const { store, owner, origin, cookieId } = await fixture(t, { env, reportFetch: async url => {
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

test('film and program invitations send once, work across browsers until the screening deadline and honor limits', async t => {
  const batches = [];
  const env = {RESEND_API_KEY:'test', STREAM_RECOVERY_FROM:'sender@example.test'};
  const mailFetch = async (url, options) => {
    batches.push({url, payload:JSON.parse(options.body), key:options.headers['Idempotency-Key']});
    return Response.json({}, {status: batches.length === 3 ? 503 : 200});
  };
  const {store, owner, listen, session, cookieId, origin} = await fixture(t, {env, mailFetch});
  const catalog = {openScreener: () => openFilm(createFileSource(sourceFile), {previewSeconds:0})};
  const server = await makeServer(null, {screenerStore:store, demoEnv:env, mailFetch, catalog});
  const viewer = env.STREAM_VIEWER_ORIGIN = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const films = ['A & B', 'Last film'].map((title, i) => {
    const film = {id:'f-' + randomUUID(), title, objectKey:i + '.mp4', revision:'r1', rights, duration:120};
    store.saveFilm(owner, bucket, film);
    return film;
  });
  const draft = store.createProgram(owner);
  const program = store.saveProgram(owner, draft.id, {...draft, title:'Two films', rights,
    members:films.map(f => ({filmId:f.id, role:'film'})), prices:{rent:null,buy:null},previewSeconds:0}, draft.version);
  const {sessionCookie} = await import('../src/workspace-access.js');
  const Cookie = sessionCookie(cookieId, 86400, 'filmmaker', false).split(';')[0];
  const guest = 'jury@example.test';
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const [i, title] of [films[0], program, films[1]].entries()) {
    const manager = origin + '/setup/screeners/' + title.id;
    const form = await (await fetch(manager, {headers:{Cookie}})).text();
    const requestId = form.match(/name="requestId" value="([^"]+)"/)[1];
    assert.match(form, /name="days" type="number" value="30"/);
    const password = i ? 'a & <b>' : '';
    const submit = () => fetch(manager, {method:'POST', redirect:'manual', headers:{Cookie,Origin:origin},
      body:new URLSearchParams({action:'create',csrf:session.csrf, version:title.version, label:'Jury',
        requestId, days:30, password, scope:'person', limit:1, emails:guest + ', JURY@EXAMPLE.test press@example.test'})});
    const result = await submit();
    if (i === 2) {
      assert.equal(result.status, 503);
      assert.deepEqual(store.screeningLinks(owner,title.id), []);
      break;
    }
    assert.equal(result.status,303);
    assert.equal((await submit()).status,303);
    const [link] = store.screeningLinks(owner,title.id);
    assert.equal(link.deadline, now + 30 * 86400000);
    assert.equal(store.screeningPassword(owner,title.id,link.id),password || null);
    const {url,payload,key} = batches[i];
    assert.equal(url,'https://api.resend.com/emails/batch');
    assert.equal(key,'screening-' + link.id);
    assert.deepEqual(payload.map(m=>m.to),[[guest],['press@example.test']]);
    const base = viewer + '/s/' + link.token + '/';
    const codes = payload.map(m=>{
      const href = m.html.match(/href="([^"]+)"/)[1];
      assert.ok(href.startsWith(base + 'invite#magic-link='));
      assert.ok(m.text.includes(href));
      const date = new Date(link.deadline).toLocaleDateString('en-US', {dateStyle:'long',timeZone:'UTC'});
      assert.ok(m.text.includes('Watch by ' + date) && m.html.includes('Watch by ' + date));
      assert.doesNotMatch(m.text,/15 minutes|works once|verify/i);
      if (password) {
        assert.ok(m.text.includes(password));
        assert.match(m.html,/a &amp; &lt;b&gt;/);
        assert.ok(!href.includes(password));
      } else assert.doesNotMatch(m.html + m.text,/Password:/);
      return href.split('=')[1];
    });
    assert.notEqual(codes[0],codes[1]);
    assert.ok(!JSON.stringify(link).includes(codes[0]));
    assert.ok(!JSON.stringify(payload[0]).includes(codes[1]));
    assert.ok(!JSON.stringify(payload[0]).includes('press@example.test'));
    const landing = await fetch(base);
    assert.doesNotMatch(await landing.text(),/name="email"|Email me a link/);
    const preview = await fetch(base + 'invite');
    assert.equal(preview.headers.get('set-cookie'),null);
    assert.equal((await preview.text()).includes('name="password"'), Boolean(password));
    const client = await screeningClient(base);
    const post = client.post;
    const open = code=>post('invite',{code,password});
    const cookie = screeningCookie;
    assert.equal((await post('request',{email:guest,password},cookie(landing))).status,410);
    assert.equal((await open('x'.repeat(43))).status,410);
    if(password) assert.equal((await post('invite',{code:codes[0],password:'wrong'})).status,403);
    Date.now.mock.mockImplementation(() => now + 20 * 86400000);
    let first = await post('invite',{code:codes[0],password},cookie(landing));
    assert.notEqual(cookie(first),cookie(landing));
    assert.equal((await post('start',{},cookie(landing))).status,403);
    const second = await open(codes[0]);
    assert.equal(first.status,303);
    assert.equal(second.status,303);
    assert.notEqual(cookie(first),cookie(second));
    assert.equal(store.screeningLinks(owner,title.id)[0].guests.some(g=>g.granted),false);
    // Leave the invitation open for two days before Play, then pause for another week.
    const day = 86400000, playTime = Date.now() + 2 * day;
    let device = cookie(first).split('=')[1];
    assert.match(first.headers.get('set-cookie'), /Max-Age=864000\b/);
    Date.now.mock.mockImplementation(() => playTime);
    const get = (path = '') => client.get(path, cookie(first), true);
    assert.match(await (await get()).text(), /Resuming won’t use another screening/);
    const start = await post('start',{},cookie(first));
    assert.equal(start.status,303);
    assert.match(start.headers.get('set-cookie'), /Max-Age=691200\b/);
    const access = () => store.screeningAccess(link.id, device);
    const admission = access().session;
    assert.ok(admission);
    assert.equal((await post('start',{},cookie(second))).status,403);
    const path = i ? 'item/1/' : '';
    assert.equal((await get(path)).status, 200);
    const copy = await screeningClient(base);
    assert.equal((await copy.get(path,cookie(first))).status,403);
    assert.equal((await copy.get(path+'key',cookie(first))).status,410);
    assert.equal((await copy.post('start',{},cookie(first))).status,403);
    assert.equal(access().session,admission);
    Date.now.mock.mockImplementation(() => playTime + 7 * day);
    store.pruneScreeningDevices();
    const resumed = await get();
    assert.equal(resumed.url, base + path);
    const player = await resumed.text();
    assert.ok(player.includes('data-session="' + admission + '"'));
    assert.ok(player.includes('data-deadline="' + link.deadline + '"'));
    assert.equal((await get(path + 'index.m3u8')).status, 200);
    assert.equal((await post('start',{},cookie(first))).status,303);
    assert.equal(access().session, admission);
    assert.equal(access().remaining, 0);
    const previous = cookie(first);
    first = await post('invite',{code:codes[0],password},previous);
    assert.equal(first.status,303);
    assert.notEqual(cookie(first),previous);
    assert.equal(access(),null, 'the old cookie is no longer a valid grant');
    device = cookie(first).split('=')[1];
    assert.equal(access().session,admission, 'renewing credentials preserves the existing view');
    assert.equal(access().member,i);
    const reopened = await open(codes[0]);
    assert.equal(reopened.status,303, 'the emailed invitation still works days later');
    assert.equal((await post('start',{},cookie(reopened))).status,403, 'opening it cannot reset a one-view limit');
    store.manageScreener(owner,title.id,link.id,'pause');
    assert.equal((await get(path + 'key')).status,410);
    assert.equal((await open(codes[0])).status,410);
    store.manageScreener(owner,title.id,link.id,'resume');
    assert.equal(access().session, admission);
    assert.equal((await post(path + 'finish',{session:admission},cookie(first))).status,204);
    assert.equal(access().session, null);
    assert.equal((await post('start',{},cookie(first))).status,403);
    store.manageScreener(owner,title.id,link.id,'remove',guest);
    assert.equal((await open(codes[0])).status,410);
    const other = await open(codes[1]);
    assert.equal(other.status,303);
    assert.equal((await post('start',{},cookie(other))).status,303);
    Date.now.mock.mockImplementation(() => link.deadline - 1);
    const media = () => client.get(path + 'index.m3u8', cookie(other));
    assert.equal((await media()).status,200);
    if (i) store.manageScreener(owner,title.id,link.id,'revoke');
    else Date.now.mock.mockImplementation(() => link.deadline);
    assert.equal((await media()).status,410);
    assert.equal((await open(codes[1])).status,410);
    Date.now.mock.mockImplementation(() => now);
  }
  assert.equal(batches.length,3);
});
