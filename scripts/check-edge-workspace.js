import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agreementFor } from '../src/filmmaker-agreement.js';
import { workspaceAssets } from '../src/workspace-assets.js';
import { unpack } from '../src/store-wire.js';

// Run against workerd and a disposable persistent SQL volume. All provider calls stay inside the harness.
const root = await mkdtemp(join(tmpdir(), 'stream-worker-tests-'));
const terms = agreementFor('live');
const messages = [];
const storageReads = [];
async function bundleWorker(entry) {
  const bundle = join(root, entry);
  // Bundle the deployed entry points without provisioning a media runtime in this test.
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', 'worker/' + entry + '.js',
    '--dry-run', '-c', 'wrangler.edge.jsonc', '--outdir', bundle], { stdio: 'pipe' });
  return { modulesRoot: bundle, modules: [
    { type: 'ESModule', path: join(bundle, entry + '.js') },
    ...(await readdir(bundle)).filter(name => name.endsWith('.html')).map(name => ({ type: 'Text', path: join(bundle, name) }))
  ] };
}
const excerptFixture = await readFile(new URL('../public/market-street-excerpt.mp4', import.meta.url));
const movieFixture = await readFile(new URL('../public/market-street.mp4', import.meta.url));
const options = {
  outboundService: async (req) => {
    if (req.url === 'https://dash.cloudflare.com/oauth2/token') {
      assert.equal((await req.formData()).get('refresh_token'), 'previous-refresh');
      return Response.json({ token_type: 'Bearer', access_token: 'renewed-usage',
        refresh_token: 'renewed-refresh', expires_in: 3600 });
    }
    if (new URL(req.url).hostname === 'api.cloudflare.com') {
      const path = new URL(req.url).pathname;
      const usage = path.includes('/r2/') || path.endsWith('/graphql');
      assert.equal(req.headers.get('Authorization'), usage ? 'Bearer renewed-usage' : 'Bearer fixture-reporting');
      storageReads.push(path);
      if (path.endsWith('/r2/metrics'))
        return Response.json({ success: true, result: { standard: { published: { payloadSize: 14e9 } } } });
      if (path.endsWith('/payment-methods'))
        return Response.json({ success: true, result: [{ default: true }] });
      if (path.endsWith('/graphql'))
        return Response.json({ data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: [] }] } } });
      return new Response(null, { status: 403 });
    }
    if (req.url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const body = await req.json();
      return Response.json({ success: body.response === 'valid' });
    }
    if (req.url === 'https://api.resend.com/emails') {
      messages.push(await req.json());
      return Response.json({ id: 'test-delivery' });
    }
    throw Error('Unexpected outbound request.');
  },
  name: 'stream-pilot',
  compatibilityDate: '2026-10-30',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { STREAM_STORE: { className: 'StreamStore', useSQLite: true } },
  bindings: {
    STREAM_PUBLIC_ORIGIN: 'https://streamyourfilm.com',
    STREAM_VAULT_KEY: randomBytes(32).toString('base64url'),
    STREAM_ADMIN_EMAIL: 'operator@example.test',
    STREAM_RECOVERY_FROM: 'identity@example.test',
    RESEND_API_KEY: 'mock',
    STREAM_TURNSTILE_SECRET_KEY: 'mock-secret',
    STREAM_TURNSTILE_SITE_KEY: 'mock-site'
  },
  serviceBindings: { ASSETS: async req => {
    if (req.url.endsWith('/film.mp4')) return new Response(movieFixture);
    if (req.url.endsWith('/market-street-excerpt.mp4')) return new Response(excerptFixture);
    const path = new URL(req.url).pathname;
    if (!Object.hasOwn(workspaceAssets, path)) return new Response(null, {status:404});
    const bytes = await readFile(new URL('../.local/worker-assets' + path, import.meta.url));
    return new Response(req.method === 'HEAD' ? null : bytes, {
      headers: path.endsWith('.png') ? {'Content-Type':'image/png'} : {}
    });
  } }
};
let mf;
try {
  const start = async (entry, bindings = {}) => new Miniflare({ ...convertV4MiniflareOptions({
    ...options, ...await bundleWorker(entry), bindings: { ...options.bindings, ...bindings }
  }), resourcePersistencePath: root });
  mf = await start('edge', { STREAM_WORKSPACE_PHASE: 'signup' });
  const landing = await mf.dispatchFetch('https://streamyourfilm.com/', { redirect: 'manual' });
  assert.equal(landing.status, 200);
  const publicPage = await landing.text();
  assert.match(publicPage, /Rent your film/);
  assert.match(publicPage, /href="\/admin\/sign-up">Sign up for free/);
  assert.doesNotMatch(publicPage, /name="email"|data-sitekey=/);
  assert.match(landing.headers.get('content-security-policy'), /media-src 'self'/);
  const site = 'https://streamyourfilm.com';
  for (const asset of ['/setup/filmmaker-home.js', '/setup/chart.js', '/program.svg', '/market-street-still.webp', '/faq.css', '/coming-soon.css', '/faq-player.png', '/favicon.svg?v=2']) {
    const response = await mf.dispatchFetch(site + asset);
    assert.equal(response.status, 200, asset);
    assert.ok((await response.arrayBuffer()).byteLength, asset);
  }
  const social = site + '/stream-social.png';
  const image = await mf.dispatchFetch(social);
  assert.equal(image.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await image.arrayBuffer());
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.equal((await mf.dispatchFetch(social, {method:'HEAD'})).status, 200);
  const discovery = await mf.dispatchFetch(site + '/robots.txt');
  assert.match(await discovery.text(), /Sitemap: https:\/\/streamyourfilm\.com\/sitemap\.xml/);
  const sitemap = await mf.dispatchFetch(site + '/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
  const pages = ['/', '/faq', '/coming-soon', '/terms', '/privacy', '/subprocessors'];
  assert.deepEqual([...((await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g))].map(m => m[1]), pages.map(path => site + path));
  for (const path of pages) {
    const res = await mf.dispatchFetch(site + path + '?campaign=sample');
    assert.equal(res.headers.get('x-robots-tag'), 'index, follow');
    const page = await res.text();
    assert.ok(page.includes('rel="canonical" href="' + site + path + '"'));
    assert.ok(page.includes('property="og:url" content="' + site + path + '"'));
    assert.ok(page.includes('property="og:image" content="' + social + '"'));
    assert.ok(page.includes('name="twitter:card" content="summary_large_image"'));
    assert.doesNotMatch(page.split('</head>')[0], /campaign=|noindex/);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.match(/<h1\b/g)?.length, 1);
    assert.doesNotMatch(page, /github\.com|Stream is open source/i);
    for (const link of ['/coming-soon', '/terms', '/privacy', '/subprocessors'])
      assert.ok(page.split('<footer')[1].includes('href="' + link + '"'));
    assert.match(page, /name="description" content="[^"]+"/);
  }
  for (const path of ['/setup/admin/header-session', '/setup/faq', '/setup/dashboard', '/admin/sign-in',
      '/poster-frame', '/example/market-street', terms.path, '/setup/agreement/pilot-live-v1']) {
    const res = await mf.dispatchFetch(site + path, {method:'HEAD', redirect:'manual'});
    assert.equal(res.headers.get('x-robots-tag'), 'noindex', path);
    assert.match(res.headers.get('cache-control'), /no-store/, path);
    assert.equal(await res.text(), '');
  }
  // The mock asset binding, like production, ignores Range and returns the full file.
  const excerpt = 'https://streamyourfilm.com/market-street-excerpt.mp4';
  const probe = await mf.dispatchFetch(excerpt, {headers:{Range:'bytes=0-1'}});
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get('content-range'), 'bytes 0-1/' + excerptFixture.length);
  assert.deepEqual(Buffer.from(await probe.arrayBuffer()), excerptFixture.subarray(0, 2));
  assert.equal((await mf.dispatchFetch(excerpt, {headers:{Range:'bytes=' + excerptFixture.length + '-'}})).status, 416);
  const film = 'https://streamyourfilm.com/example/market-street/film.mp4';
  const tail = await mf.dispatchFetch(film, { headers: { Range: 'bytes=-2' } });
  assert.equal(tail.status, 206);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), movieFixture.subarray(-2));
  const removed = await mf.dispatchFetch('https://streamyourfilm.com/example/market-street/checkout?offer=rent&tip=10', {
    method: 'POST', headers: { Origin: 'https://streamyourfilm.com' }
  });
  assert.ok([404, 405].includes(removed.status), 'The public demo has no payment endpoint: ' + removed.status);
  const home = await mf.dispatchFetch('https://streamyourfilm.com/setup/home', {redirect:'manual'});
  assert.equal(home.headers.get('location'), '/');
  const res = await mf.dispatchFetch('https://streamyourfilm.com/admin/sign-up');
  const html = await res.text();
  if (res.status !== 200) throw Error(res.status + ' ' + html.slice(0, 400));
  assert.match(html, /Sign up for Stream/);
  console.log('Worker homepage and SQLite store opened.');
  for (const [name, test] of [
    ['', /Vimeo import<small>Coming soon/],
    ['faq', /How do I put a film.*id="vimeo".*Coming soon.*Add a film/s],
    ['privacy', /<h1>Privacy policy<\/h1>/],
    ['terms', /Version 3.*charged real money/s],
    ['subprocessors', /Cloudflare.*Resend.*Stripe.*University of New Mexico.*Vimeo/s],
    ['setup/agreement/filmmaker-v2', /Version 2/],
    ['example/market-street', /data-payment-mode="example"/],
    [terms.path.slice(1), /Stream takes no cut/],
    ['setup/agreement/pilot-live-v1', /Live pilot edition 1/],
    ['admin/sign-in', /Email me a sign-in link/]
  ]) {
    const r = await mf.dispatchFetch('https://streamyourfilm.com/' + name);
    assert.equal(r.status, 200);
    assert.match(await r.text(), test);
  }
  console.log('Verified FAQ, versioned agreement and admin sign-in.');
  const origin = 'https://streamyourfilm.com';
  const post = (path, fields, cookie, referer = origin) =>
    mf.dispatchFetch(origin + path, {
      method: 'POST',
      body: new URLSearchParams(fields).toString(),
      headers: { origin: referer, 'content-type': 'application/x-www-form-urlencoded', ...(cookie && { cookie }) },
      redirect: 'manual'
    });
  const get = (path, cookie) => mf.dispatchFetch(origin + path, { headers: { cookie }, redirect: 'manual' });
  const fields = { email: 'maker@example.test', agreement: terms.version, 'cf-turnstile-response': 'valid' };
  assert.equal((await post('/admin/sign-up/request', fields, undefined, 'https://other.example')).status, 403);
  assert.equal((await post('/admin/sign-up/request', { ...fields, 'cf-turnstile-response': 'bad' })).status, 400);
  assert.equal((await post('/admin/sign-up/request', { ...fields, agreement: 'pilot-v1' })).status, 400);
  const requested = await post('/admin/sign-up/request', fields);
  assert.equal(requested.status, 200, (await requested.text()).match(/feedback[^>]*>([^<]*)/)?.[1]);
  async function lastCode(number) {
    for (let i = 0; i < 40 && messages.length < number; i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(messages.length, number);
    const message = messages.at(-1);
    const link = new URL(message.text.match(/https:\S+/)[0]);
    assert.deepEqual([...message.html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [link.href]);
    assert.ok(message.html.includes('<title>' + message.subject + '</title>'));
    assert.equal(link.origin, origin);
    return new URLSearchParams(link.hash.slice(1)).get('magic-link');
  }
  const code = await lastCode(1);
  assert.equal((await post('/admin/sign-up', { agreement: 'pilot-v1', code })).status, 401);
  const confirmed = await post('/admin/sign-up', { agreement: fields.agreement, code });
  assert.equal(confirmed.status, 303);
  const cookie = confirmed.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /__Secure-stream_setup=/);
  assert.equal((await post('/admin/sign-up', { agreement: fields.agreement, code })).status, 401);
  const signupWorkspace = await (await get('/setup/settings', cookie)).text();
  assert.match(signupWorkspace, /maker@example.test/);
  assert.match(signupWorkspace, /Only account access is available/);
  assert.equal((await get('/setup/admin', cookie)).status, 303);
  assert.equal((await get('/setup/home', cookie)).headers.get('location'), '/setup/dashboard');
  assert.equal(
    (await post('/admin/sign-in/request', { ...fields, email: 'operator@example.test' })).status,
    200
  );
  const acode = await lastCode(2);
  assert.equal((await post('/setup/sign-in', { code: acode })).status, 401);
  const admin = await post('/admin/sign-in', { code: acode });
  assert.equal(admin.status, 303);
  const acookie = admin.headers.get('set-cookie').split(';')[0];
  async function checkHeader(cookie, action) {
    const res = await get('/setup/admin/header-session', cookie);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    const session = await res.json();
    if (action) {
      assert.equal(session.action, action);
      assert.ok(session.csrf);
    } else assert.equal(session, null);
  }
  await checkHeader('', null);
  for (const value of [cookie, acookie]) await checkHeader(value + '; ' + value, null);
  await checkHeader(cookie, '/setup/sign-out');
  await checkHeader(acookie, '/setup/admin/sign-out');
  assert.match(await (await get('/setup/admin', acookie)).text(), /Platform analytics/);
  await mf.dispose();
  mf = await start('container', { STREAM_WORKSPACE_PHASE: 'full', STRIPE_CONNECT_SECRET_KEY: 'sk_live_fixture', STRIPE_CONNECT_CLIENT_ID: 'ca_fixture',
    CLOUDFLARE_OAUTH_CLIENT_ID: 'test-client', CLOUDFLARE_OAUTH_CLIENT_SECRET: 'fixture-secret',
    STREAM_SALES_TERRITORIES: 'worldwide' });
  // A fresh email address needs no invitation or operator action on the full deployment.
  const signupPage = await (await get('/admin/sign-up', '')).text();
  assert.ok(signupPage.includes(terms.path));
  assert.ok(signupPage.includes('name="agreement" value="' + terms.version + '" required'));
  assert.doesNotMatch(signupPage, /\b(pilot|beta)\b|Only account access|test payments/i);
  assert.equal((await post('/admin/sign-up/request', {...fields, email:'new@example.test'})).status, 200);
  const signupResult = await post('/admin/sign-up', { agreement:terms.version, code:await lastCode(3) });
  assert.equal(signupResult.status, 303);
  assert.equal(signupResult.headers.get('location'), '/setup/settings');
  const newCookie = signupResult.headers.get('set-cookie').split(';')[0];
  const firstSettings = await (await get('/setup/settings', newCookie)).text();
  for (const text of ['new@example.test','Open Cloudflare R2','Create a Stripe account',
      'Connect my Stripe account','Viewers can pay in U.S. dollars wherever Stripe accepts their card.']) {
    assert.ok(firstSettings.includes(text), text);
  }
  assert.doesNotMatch(firstSettings, /\b(pilot|beta)\b|test payments|Only account access/i);
  const firstDashboard = await (await get('/setup/dashboard', newCookie)).text();
  assert.match(firstDashboard, /Add a film/);
  assert.match(firstDashboard, /disabled>Import from Vimeo <small>Coming soon/);
  assert.doesNotMatch(firstDashboard, /href="\/setup\/vimeo"/);
  assert.match(firstDashboard, /Add at least two films to your library to create a program/);
  assert.equal((await get('/setup/admin', newCookie)).status, 303);
  console.log('Verified public signup to full R2, Stripe and dashboard controls without an invitation.');
  const ns = await mf.getDurableObjectNamespace('STREAM_STORE');
  const ledger = ns.get(ns.idFromName('pilot-live'));
  async function call(method, ...args) {
    const result = await ledger.call(method, args);
    assert.ifError(result.error);
    return unpack(result.value);
  }
  assert.deepEqual(await call('rentalsForReference','0123ABCD'),{matches:[]});
  const maker = await call('session', cookie.split('=')[1], 'filmmaker');
  const bucket = { accountId: 'a'.repeat(32), bucket: 'test-bucket', jurisdiction: 'default', uploads: true };
  await call('saveBucket', maker.owner, { ...bucket, accessKeyId: 'fixture', secretAccessKey: 'test-secret' });
  const guide = await (await get('/setup/settings?reporting=token', cookie)).text();
  assert.match(guide, /Set up automatic reporting/);
  assert.match(guide, /Create a reporting token in Cloudflare/);
  await call('saveProvider', maker.owner, 'cf-token', bucket.accountId, 'fixture-reporting');
  await call('saveProvider', maker.owner, 'cf-usage', bucket.accountId, { expires: 1, refresh: 'previous-refresh' });
  await call('saveProvider', maker.owner, 'cf-report', bucket.accountId, { checked: 1 });
  assert.equal((await call('dueReports')).length, 1);
  assert.equal(await call('providerData', maker.owner, 'cf-token', bucket.accountId), 'fixture-reporting');
  const worker = await mf.getWorker();
  await worker.scheduled({ cron: '*/15 * * * *' });
  assert.equal(await call('reportFailed', maker.owner, bucket.accountId), false);
  assert.equal(storageReads.length, 6);
  assert.equal((await call('providerData', maker.owner, 'cf-usage', bucket.accountId)).refresh, 'renewed-refresh');
  const updated = await (await get('/setup/settings', cookie)).text();
  assert.match(updated, /14 GB/);
  assert.match(updated, /Primary payment method on file/);
  assert.doesNotMatch(updated, /fixture-reporting|renewed-refresh|renewed-usage|fixture-secret/);
  await ledger.refreshStorageReports();
  assert.equal(storageReads.length, 6);
  console.log('Verified automatic R2 reporting and the refresh interval without the media runtime.');
  const id = 'f-' + randomUUID();
  await call('saveFilm', maker.owner, bucket, { id, title: 'My first film', revision: 'sample-cut', duration: 30 });
  await call('setFilmPublication', maker.owner, id, true);
  await call('createProgram', maker.owner);
  await call('changeCoupon',maker.owner,{action:'save',code:'WORKER',type:'amount',value:'1',titleId:id,kind:'rent',maxUses:'2'});
  assert.equal((await call('couponForOrder',maker.owner,id,'rent',100,'worker')).amount,0);
  const coupons = await get('/setup/settings?section=coupons',cookie);
  const couponPage = await coupons.text();
  assert.match(couponPage, /<h2>WORKER<\/h2>/);
  assert.match(couponPage, /aria-label="Uses for WORKER" aria-valuetext="0 of 2 used or reserved"/);
  const settings = await get('/setup/settings?bucket=change', cookie);
  const settingsPage = await settings.text();
  assert.match(settingsPage, /maker@example.test/);
  assert.match(settingsPage, /Cancel bucket change/);
  assert.doesNotMatch(settingsPage, /WORKER|action="\/setup\/coupons"/);
  assert.match(settingsPage, /test-bucket/);
  assert.match(settingsPage, /action="\/setup\/stripe\/start"/);
  assert.doesNotMatch(settingsPage, /test-secret/);
  const dashboard = await get('/setup/dashboard?film=' + id, cookie);
  assert.match(dashboard.headers.get('cache-control'), /private, no-store/);
  assert.match(dashboard.headers.get('content-security-policy'), /frame-src https:\/\/watch.streamyourfilm.com/);
  const markup = await dashboard.text();
  assert.ok(markup.includes('id="' + id + '" open'));
  assert.match(markup, /My first film/);
  assert.match(markup, /Untitled program/);
  assert.ok(markup.includes('src="https://watch.streamyourfilm.com/embed/' + id));
  assert.doesNotMatch(markup, /test-secret|test-bucket/);
  const screening = await call('createScreener', maker.owner, id, 'sample-cut', {
    label:'Test screening', emails:[], password:'fixture-hash', sharedPassword:'test-screening-password',
    individual:false, allowance:null, deadline:Date.now()+86400000
  });
  assert.equal(await call('screeningPassword', maker.owner, id, screening), 'test-screening-password');
  assert.equal(await call('screeningPassword', 'other', id, screening), null);
  const screeningPage = await (await get('/setup/dashboard?film=' + id + '&tab=screeners', cookie)).text();
  assert.match(screeningPage, /data-show-password/);
  assert.doesNotMatch(screeningPage, /test-screening-password|fixture-hash/);
  await call('manageScreener', maker.owner, id, screening, 'revoke');
  assert.equal(await call('screeningPassword', maker.owner, id, screening), null);
  for (const [section, expected] of [['price', /Leave a price blank/], ['screeners', /Create screening link/], ['analytics', /No viewing data to show with these filters/]]) {
    const tab = await get('/setup/dashboard?film=' + id + '&tab=' + section, cookie);
    assert.equal(tab.status, 200);
    assert.match(await tab.text(), expected);
  }
  for (const path of ['/setup/dashboard.js', '/setup/save-state.js', '/setup/film-embed.js', '/setup/thumbnail.js', '/setup/thumbnail-frame.js', '/setup/poster-preview.js', '/setup/poster-display.js', '/setup/program-player.js', '/program-lineup.css']) {
    const source = await readFile(new URL('../.local/worker-assets' + path, import.meta.url), 'utf8');
    assert.equal(await (await get(path, cookie)).text(), source, path);
  }
  const posterFrame = await get('/poster-frame');
  assert.equal(posterFrame.status, 200);
  assert.match(posterFrame.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(await posterFrame.text(), /src="\/setup\/poster-display.js"/);
  const refresh = token => mf.dispatchFetch(origin + '/setup/dashboard', { headers: { cookie, 'X-Stream-Analytics': token } });
  assert.equal((await refresh('old')).status, 401);
  const fragment = await refresh(maker.csrf);
  assert.equal(fragment.headers.get('x-stream-analytics'), '1');
  assert.doesNotMatch(await fragment.text(), /<form|<iframe/);
  assert.equal((await get('/setup/dashboard', acookie)).headers.get('location'), '/admin/sign-in');
  assert.equal((await get('/setup/admin', cookie)).headers.get('location'), '/admin/sign-in');
  // An action that really needs the absent container still takes the origin route.
  assert.equal((await post('/setup/next', { csrf: maker.csrf }, cookie)).status, 503);
  const adminPage = await (await get('/setup/admin', acookie)).text();
  assert.match(adminPage, /Platform analytics/);
  assert.match(adminPage, /Stream income.*Filmmaker net.*Tip rate/s);
  assert.match(adminPage, /new@example.test/);
  assert.match(await (await get('/setup/admin?sort=netRevenue', acookie)).text(), /aria-sort="descending"><a [^>]*>Filmmaker net/);
  assert.match(adminPage, /action="\/setup\/admin\/watermark"/);
  assert.match(adminPage, /new-mexico\.csv/);
  assert.match(adminPage,/action="\/setup\/admin\/monthly-sales"/);
  console.log('Full Worker served signed-in filmmaker pages, scripts and live reports without a media runtime.');
  const csrf = adminPage.match(/name="csrf" value="([^"]+)"/)[1];
  const signedOut = await post('/setup/admin/sign-out', {csrf}, acookie);
  assert.equal(signedOut.headers.get('location'), '/admin/sign-in');
  assert.equal((await get('/setup/admin', acookie)).headers.get('location'), '/admin/sign-in');
  await checkHeader(acookie, null);
  assert.equal((await post('/setup/sign-out', { csrf: maker.csrf }, cookie)).status, 303);
  for (const path of ['/setup/settings', '/setup/dashboard']) {
    assert.equal((await get(path, cookie)).headers.get('location'), '/admin/sign-in');
  }
  console.log('Verified one-time signup, role-based sign-in, sign-out and session separation through restart.');
} finally {
  try {
    await mf?.dispose();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
