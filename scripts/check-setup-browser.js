// Exercise the real setup routes, SQLite store, media inspection and forms with
// synthetic provider accounts. No Stripe or Cloudflare account is contacted.
import { agreementPath } from '../src/filmmaker-agreement.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createPublicFilms } from '../src/public-films.js';
import sharp from 'sharp';
import { createThumbnails } from '../src/thumbnails.js';
import { thumbnailBucket, testWriterId, testWriterSecret } from '../test/fixtures/thumbnail-r2.js';
import { filmUploadBucket } from '../test/fixtures/film-upload-r2.js';
import { createRentalAuthority } from '../src/rental.js';
import { chromium } from 'playwright';
import { makeServer } from '../src/server.js';
import { subtitleEditor } from '../src/subtitle-editor.js';
import { createSetup } from '../src/setup.js';
import { createFileSource, createR2Source } from '../src/source.js';

const temporary = await mkdtemp(path.join(tmpdir(), 'stream-setup-browser-'));
const evidence = process.env.EVIDENCE_DIR ? path.resolve(process.env.EVIDENCE_DIR) : null;
const fixture = path.join(temporary, 'clock.mp4');
const report = { providers: 'Synthetic Stripe and R2', scenarios: [] };
const savedKey = 'First cut/Short film.mp4';
const extensionlessKey = 'Masters/Final without extension';
const accountId = 'a'.repeat(32);
const bucket = 'screening-room-test';
const access = testWriterId;
const secret = testWriterSecret;
const replacementId = '9'.repeat(32);
const bucketUrl = `https://dash.cloudflare.com/${accountId}/r2/default/buckets/${bucket}`;
const readToken = 'syntheticbucketreadtoken'.repeat(2);
let browser, server, viewer, setup;
let publishedEmbeds = '';
const trace = [];
const emails = [];
const starts = [];
const callbacks = new Map();
let providerCalls = 0;
let guidedTokenAttempts = 0, guidedKeyAttempts = 0;
const stripe = {
  configured: true, existingOAuth: true, mode: 'test',
  async start(ctx, intent, country) {
    providerCalls++;
    assert.ok(['new', 'existing', 'reuse', 'resume'].includes(intent));
    if (['new', 'reuse'].includes(intent) && !ctx.state.accountId) {
      if (!country) return { countryRequired: true };
      assert.equal(country, intent === 'new' ? 'CA' : 'FR');
    }
    starts.push(intent);
    ctx.state.accountId ||= 'acct_qa' + intent + ctx.creatorId.replace(/[^a-z0-9]/gi, '');
    ctx.state.creatorId = ctx.creatorId;
    ctx.state.channel = intent === 'existing' ? 'oauth' : 'hosted';
    assert.ok(ctx.claimAccount(ctx.state.accountId, 'test'));
    ctx.state.status = 'action_required';
    await ctx.save();
    return { redirect: '/fixture/provider' };
  },
  async callback(ctx) {
    providerCalls++;
    const count = (callbacks.get(ctx.creatorId) || 0) + 1;
    callbacks.set(ctx.creatorId, count);
    ctx.state.status = ctx.creatorId === 'qa-new-new' && count === 1 ? 'action_required' : 'ready';
    ctx.state.chargesEnabled = ctx.state.payoutsEnabled = ctx.state.status === 'ready';
    ctx.state.businessName = 'Screening room test';
    await ctx.save();
    return { status: ctx.state.status };
  },
  async refresh(ctx) {
    providerCalls++;
    return { status: ctx.state.status };
  }
};

async function checkSiteFrame(page, signOutPath, guestSignIn = false) {
  const banner = page.getByRole('banner');
  const logout = banner.getByRole('button', { name: 'Sign out', exact: true });
  if (signOutPath) await logout.waitFor();
  const links = ['Stream', 'FAQ'];
  if (guestSignIn) links.push('Sign in');
  if (signOutPath) links.push('Dashboard');
  assert.deepEqual(await banner.getByRole('link').allTextContents(), links);
  assert.equal(await banner.getByRole('combobox').count(), 0);
  const appearance = page.getByRole('contentinfo').getByRole('button', { name: 'Dark mode' });
  await appearance.waitFor();
  assert.ok(await appearance.evaluate(button => {
    const control = button.getBoundingClientRect();
    const footer = button.closest('.site-footer-inner');
    const nav = footer.querySelector('.footer-links');
    const links = [...nav.querySelectorAll('a')];
    const bounds = footer.getBoundingClientRect();
    const credit = document.createRange();
    credit.selectNodeContents(footer.querySelector('span'));
    const label = credit.getBoundingClientRect();
    const items = links.map(link=>link.getBoundingClientRect());
    const first = items[0], last = items.at(-1);
    return links.map(link=>link.pathname).join(' ') === '/coming-soon /terms /privacy /subprocessors' &&
      Math.abs(control.right - bounds.right) <= 1 && label.right < control.left &&
      credit.getClientRects().length === 1 && items.every((item, i) =>
        item.left >= bounds.left - 1 && item.right <= bounds.right + 1 && item.height >= 44 &&
        (i === 0 || items[i - 1].right < item.left || items[i - 1].bottom <= item.top)) &&
      (matchMedia('(max-width: 54rem)').matches ? first.top >= control.bottom :
        first.left > label.right && last.right < control.left && Math.abs(first.top - control.top) <= 1);
  }), 'Footer links sit beside the appearance button or below it on narrow screens');
  if (guestSignIn) assert.equal(await banner.getByRole('link', {name:'Sign in'}).getAttribute('href'), '/admin/sign-in');
  if (signOutPath) {
    assert.equal(await logout.evaluate(button => new URL(button.form.action).pathname), signOutPath);
    const brand = await banner.locator('.brand').boundingBox();
    const button = await logout.boundingBox();
    assert.ok(Math.abs(brand.y + brand.height / 2 - button.y - button.height / 2) <= 1, 'Account actions fit on the header row');
  } else {
    assert.equal(await logout.count(), 0);
  }
}

async function checkDemoOrderFits(frame) {
  // The child and its host can finish resizing on different animation frames.
  const panel = await frame.locator('#payment').elementHandle();
  const player = await panel.ownerFrame();
  await player.waitForFunction(payment => {
    const { top, bottom } = payment.getBoundingClientRect();
    return [top, innerHeight - bottom].every(pixels => pixels >= -1 && pixels <= 40);
  }, panel, { timeout: 1500 });
}

async function checkDemoPosition(page, origin) {
  const embedRequest = '**/example/market-street';
  const { promise, resolve } = Promise.withResolvers();
  await page.route(embedRequest, async route => { await promise; await route.continue(); });
  const heading = page.getByRole('heading', {name: 'Rent your film. We take 0%.'});
  const open = page.getByRole('link', { name:'Try the player' });
  const dialog = page.getByRole('dialog', {name:'Try the Stream player'});
  const poster = dialog.locator('iframe[title^="Example Stream player"]');
  let initialHeading, initialPoster;
  try {
    await page.goto(origin, {waitUntil:'domcontentloaded'});
    initialHeading = await heading.boundingBox();
    assert.equal(await page.locator('.home-demo iframe').getAttribute('src'), null);
    await open.focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', {name:'Close player'}).evaluate(button=>button === document.activeElement),true);
    initialPoster = await poster.boundingBox();
  } finally {
    resolve();
  }
  const frame = poster.contentFrame();
  await frame.getByRole('button', {name: 'Play in player'}).waitFor();
  await page.unroute(embedRequest);
  const loaded = await heading.boundingBox();
  const loadedPoster = await poster.boundingBox();
  assert.ok(Math.abs(loaded.y - initialHeading.y) <= 1, 'The introduction should stay in place as the poster loads');
  assert.deepEqual(loadedPoster, initialPoster, 'The opening iframe should keep its position and size through load');
  assert.ok(await frame.locator('#example-offers').evaluate(button => {
    const bottom = button.getBoundingClientRect().bottom;
    return bottom <= innerHeight && innerHeight - bottom <= 32;
  }), 'The opening controls should fit in the reserved frame');
  for (const name of ['Try renting or buying', 'Rent · $5.50', 'Back to film', 'Buy · $11.00', 'Back to film']) {
    const button = frame.getByRole('button', {name, exact: true});
    await button.scrollIntoViewIfNeeded();
    const before = await heading.boundingBox();
    await button.click();
    // Allow the embedded document's resize observer and the host layout to settle.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (name.startsWith('Rent ·') || name.startsWith('Buy ·')) await checkDemoOrderFits(frame);
    const after = await heading.boundingBox();
    assert.ok(Math.abs(after.y - before.y) <= 1 && Math.abs(after.x - before.x) <= 1,
      'Homepage heading moved when clicking ' + name + ': ' + JSON.stringify({before, after}));
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.locator('.home-demo iframe[src]').waitFor({state:'detached'});
  assert.ok(await open.evaluate(a=>document.activeElement===a), 'Return focus to Try the player');
  assert.deepEqual(await heading.boundingBox(), initialHeading);
}

async function checkSignup(page, origin) {
  const email = 'new-filmmaker@example.test';
  const openEmail = async address => {
    const message = emails.at(-1);
    assert.deepEqual(message.to, [address]);
    const link = message.text.match(/http:\S+/)[0];
    const preview = await page.request.get(link);
    assert.equal(preview.status(), 200);
    assert.equal(preview.headers()['set-cookie'], undefined);
    await page.goto(link, {waitUntil:'commit'});
    return link;
  };
  const signInByEmail = async (address, dashboard) => {
    await page.goto(origin + '/admin/sign-in');
    await page.getByLabel('Email address').fill(address);
    await page.getByRole('button',{name:'Email me a sign-in link'}).click();
    await page.getByRole('status').filter({hasText:/If this email is linked to an account, we'll send you a sign-in link/}).waitFor();
    const link = await openEmail(address);
    await page.waitForURL(origin + dashboard);
    return link;
  };
  await page.goto(origin);
  await page.getByRole('heading', {name:'Rent your film. We take 0%.'}).waitFor();
  const originalSize = page.viewportSize();
  await page.setViewportSize({...originalSize, width: 320});
  await checkSiteFrame(page, null, true);
  await page.setViewportSize(originalSize);
  assert.equal(await page.getByLabel('Email address').count(), 0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const pause = page.getByRole('button', {name:'Pause animation'});
  await pause.click();
  await page.getByRole('button', {name:'Resume animation'}).click();
  await page.emulateMedia({reducedMotion:'reduce'});
  await pause.waitFor({state:'hidden'});
  await page.locator('.stream-art canvas').click();
  const frame = page.frameLocator('iframe[title="Example Stream player for A Trip Down Market Street"]');
  const sample = frame.locator('video');
  await frame.getByRole('button', {name: 'Play 10-second preview'}).click();
  await sample.evaluate(video => video.readyState >= 2 || new Promise(resolve => video.addEventListener('loadeddata', resolve, {once:true})));
  assert.equal(await sample.evaluate(video => video.duration), 10);
  await sample.evaluate(video => { video.currentTime = 9.8; });
  const checkOffersVisible = async () => {
    const buy = frame.locator('#buy');
    await buy.waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const button = await buy.boundingBox();
    const dialog = await page.locator('.home-demo').boundingBox();
    assert.ok(button.y > dialog.y && button.y + button.height <= dialog.y + dialog.height + 1,
      'The demo shows the offers after playback and on return from checkout');
  };
  await frame.getByRole('button', {name: 'Rent · $5.50'}).waitFor();
  await checkOffersVisible();
  await frame.getByRole('slider', {name:'Optional tip'}).fill('0');
  await frame.getByRole('button', {name:'Buy · $10.00'}).click();
  await frame.getByText('Example purchase · Watch and download').waitFor();
  await frame.getByText(/No card needed/).waitFor();
  await checkDemoOrderFits(frame);
  await frame.getByRole('button', {name:'Back to film'}).click();
  await checkOffersVisible();
  for (const [kind, label] of [['rent', 'Try the rental'], ['buy', 'Try the purchase']]) {
    await frame.locator('#' + kind).click();
    await frame.getByRole('button', {name:label,exact:true}).click();
    await frame.getByRole('button', {name:'Watch the full film'}).waitFor();
    assert.ok((await sample.getAttribute('src')).endsWith('/example/market-street/film.mp4'));
    assert.equal(await frame.locator('#example-download').isVisible(), kind === 'buy');
    if (kind === 'rent') await frame.getByRole('button', {name:'Try the other option'}).click();
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    frame.locator('#example-download').click()
  ]);
  const original = await readFile(new URL('../public/market-street.mp4', import.meta.url));
  assert.ok(original.equals(await readFile(await download.path())), 'The demo purchase downloads the full film');
  await page.getByRole('button',{name:'Close player'}).click();
  await page.getByRole('contentinfo').getByRole('link', {name:'Privacy policy'}).click();
  await page.getByRole('heading', {name:'Privacy policy',exact:true}).waitFor();
  await checkSiteFrame(page, null, true);
  await page.goBack();
  await page.getByRole('link', {name:'Sign up for free'}).click();
  await page.waitForURL(origin + '/admin/sign-up');
  const agree = page.getByRole('checkbox', {name:'I agree to the filmmaker agreement.'});
  assert.equal(await agree.isChecked(), false);
  await page.getByLabel('Email address').fill(email);
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', {name:'filmmaker agreement',exact:true}).click();
  const agreement = await opened;
  await agreement.getByRole('heading', {name:'Your film stays yours'}).waitFor();
  assert.equal(new URL(agreement.url()).pathname, agreementPath);
  assert.doesNotMatch(await agreement.content(), /\b(pilot|beta)\b/i);
  await checkSiteFrame(agreement, null, true);
  await agreement.close();
  assert.equal(await page.getByLabel('Email address').inputValue(),email);
  await checkSiteFrame(page, null, true);
  assert.equal(await agree.evaluate(input => input.required), true);
  await agree.check();
  await page.getByRole('button',{name:'Email me a sign-up link'}).click();
  await page.getByRole('status').filter({hasText:/Check your inbox/}).waitFor();
  await openEmail(email);
  await page.waitForURL(origin + '/setup/settings');
  await page.getByRole('heading', {name:'Settings', exact:true}).waitFor();
  await page.getByText('Signed in as ' + email).waitFor();
  await checkSiteFrame(page, '/setup/sign-out');
  const checkPublicPages = async (signOut, dashboard) => {
    for (const path of ['/faq', '/coming-soon', '/terms', '/privacy', '/subprocessors', agreementPath]) {
      await page.goto(origin + path);
      await checkSiteFrame(page, signOut);
      const link = page.getByRole('banner').getByRole('link', {name:'Dashboard', exact:true});
      assert.equal(await link.getAttribute('href'), dashboard);
      await link.click();
      await page.waitForURL(origin + dashboard);
    }
    await page.goto(origin);
    await checkSiteFrame(page, signOut);
    const homeDashboard = page.getByRole('banner').getByRole('link', {name:'Dashboard', exact:true});
    assert.equal(await homeDashboard.getAttribute('href'),dashboard);
    const account = page.getByRole('link', {name:'Go to dashboard'});
    assert.equal(await account.getAttribute('href'),dashboard);
    await account.click();
    await page.waitForURL(origin + dashboard);
  };
  await page.setViewportSize({...originalSize, width:320});
  await checkPublicPages('/setup/sign-out', '/setup/dashboard');
  await page.setViewportSize(originalSize);
  await page.goto(origin + '/privacy');
  await checkSiteFrame(page, '/setup/sign-out');
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  const usedLink = await signInByEmail(email, '/setup/dashboard');
  await page.getByText('Signed in as ' + email).waitFor();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.goto(usedLink, {waitUntil:'commit'});
  await page.getByRole('alert').filter({hasText:'Ask for a new one below'}).waitFor();
  await page.getByLabel('Email address').waitFor();

  const operator = 'operator@example.test';
  setup.store.enrollLogin('Test operator', 'admin', operator);
  await signInByEmail(operator, '/setup/admin');
  await page.getByRole('heading', {name:'Platform analytics', exact:true}).waitFor();
  await checkPublicPages('/setup/admin/sign-out', '/setup/admin');
  await page.goto(origin);
  await checkSiteFrame(page, '/setup/admin/sign-out');
  await page.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(origin + '/admin/sign-in');
  await checkSiteFrame(page);
}

async function checkAppearance(page, origin) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(origin + '/setup/sign-in');
  const choice = page.getByRole('button', { name: 'Dark mode' });
  const scheme = mode => page.waitForFunction(expected =>
    getComputedStyle(document.documentElement).colorScheme === expected &&
    document.querySelector('[data-appearance-toggle]').getAttribute('aria-pressed') === String(expected === 'dark'), mode);
  await scheme('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await scheme('light');
  await choice.click();
  await scheme('dark');
  await choice.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.ok(await choice.evaluate(button => document.activeElement === button && getComputedStyle(button).outlineStyle === 'solid'));
  await page.reload();
  await scheme('dark');
  const second = await page.context().newPage();
  try {
    await second.emulateMedia({ colorScheme: 'light' });
    await second.goto(origin + '/setup/sign-in');
    await second.getByRole('button', { name: 'Dark mode', pressed: true }).click();
    await scheme('light');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.appearance), 'system');
    await choice.click();
    await second.getByRole('button', { name: 'Dark mode', pressed: true }).waitFor();
  } finally { await second.close(); }
}

async function signIn(page, origin, owner) {
  // Bookmarked invitation links still carry their fragment to the shared sign-in page.
  await page.goto(origin + '/setup/sign-in#' + setup.store.invite(owner));
  await page.getByRole('button', { name: 'Continue to Stream' }).click();
  await page.waitForURL(origin + '/setup/dashboard');
  await page.goto(origin + '/setup/settings');
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
}

async function checkFieldHelp(section) {
  await section.locator('.info-button').first().waitFor({state:'attached'});
  const missing = await section.locator('input:not([type=hidden]), textarea, select:not(.dw-admin-mobile-tabs__control)').evaluateAll(fields =>
    fields.filter(field => !(field.getAttribute('aria-describedby') || '').split(' ').some(id =>
      document.getElementById(id)?.getAttribute('role') === 'tooltip')).map(field => field.name || field.type));
  assert.deepEqual(missing, [], 'Every field, including optional fields, has its own description');
}

async function checkBillingWidth(frame) {
  const billing = frame.locator('.film-credits').first();
  await billing.waitFor();
  const fits = await billing.evaluate(block => {
    const width = element => element.getBoundingClientRect().width;
    return Math.abs(width(block) - width(block.closest('.program-entry, .details'))) <= 2 &&
      getComputedStyle(block).whiteSpace === 'normal';
  });
  assert.ok(fits, 'Credits wrap across the full available width of the film or program entry');
}

async function checkOverviewHelp(page) {
  const overview = page.locator('#overview');
  assert.equal(await overview.locator('.revenue-chart, .order-shares progress').count(), 0);
  const breakdown = overview.locator('.analytics-breakdown');
  assert.ok(await breakdown.locator('[data-stat="taxCollected"]').isVisible(), 'Tax and fees are visible in Overview');
  const buttons = overview.getByRole('button', {name:/^Help for /});
  const card = await overview.locator('.analytics-summary').boundingBox();
  const grid = await breakdown.locator('.film-stats').boundingBox();
  assert.ok(Math.abs(grid.width - card.width) < 1, 'The visible metrics fill the card');
  assert.equal(await buttons.count(), await overview.locator('dt').count());
  const iconGap = await overview.locator('.metric-label-end').first().evaluate(end => {
    const text = document.createRange();
    text.selectNodeContents(end.firstChild);
    return end.querySelector('svg').getBoundingClientRect().left - text.getBoundingClientRect().right;
  });
  assert.ok(iconGap >= 0 && iconGap <= 6, 'The info icon sits next to the final word');
  const button = overview.getByRole('button', {name:'Help for Net Revenue',exact:true});
  const tip = page.getByRole('tooltip');
  await button.hover();
  await tip.waitFor();
  assert.match(await tip.innerText(), /card fees/);
  await page.keyboard.press('Escape');
  await tip.waitFor({state:'hidden'});
  await button.click();
  await tip.waitFor();
  await page.getByRole('heading', {name:'Overview',exact:true}).click();
  await tip.waitFor({state:'hidden'});
  await overview.getByRole('button', {name:'Help for Purchases',exact:true}).focus();
  await page.keyboard.press('Tab');
  await tip.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-expanded')), 'true');
  await page.keyboard.press('Escape');
  await tip.waitFor({state:'hidden'});
  assert.equal(await overview.getByRole('link',{name:'How these numbers are calculated'}).getAttribute('href'), '/setup/faq#dashboard-analytics');
}

async function checkRevenueChart(context, origin, store, spec) {
  const order = store.reserveViewerOrder({ ...spec, tokenHash: 'overview-sale', platform: 'acct_platform',
    origin, kind: 'rent', amount: spec.prices.rent });
  store.bindViewerSession(order.orderId, 'cs_overview');
  const payment = { intentId: 'pi_overview', chargeId: 'ch_overview', paidAt: Math.floor(Date.now() / 1000),
    refundedAmount: 0, disputeStatus: null, revocationReason: null };
  const saved = store.reconcileViewerPayment(store.viewerOrderById(order.orderId), payment);
  const page = await context.newPage();
  try {
    await page.goto(origin + '/setup/dashboard');
    const overview = page.locator('#overview');
    const chart = overview.getByRole('slider');
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await chart.press('Home');
    assert.match(await chart.getAttribute('aria-valuetext'), /\$0\.00$/);
    await chart.press('End');
    assert.equal(await chart.getAttribute('aria-valuenow'), '29');
    await chart.click({ position: { x: 1, y: 20 } });
    assert.equal(await chart.getAttribute('aria-valuenow'), '0');
    await chart.press('ArrowRight');
    assert.equal(await chart.getAttribute('aria-valuenow'), '1');
    assert.ok(await overview.getByText('Awaiting final Stripe fees').isVisible());
    store.reconcileViewerPayment(saved, { ...payment, stripeFeeCents: 40 });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await overview.locator('[data-report="overview"]:not([data-pending-fees])').waitFor();
    assert.equal(await overview.locator('[data-stat="netPerOrder"] dd').innerText(), '$' + ((spec.prices.rent - 40) / 100).toFixed(2));
    assert.equal(await chart.getAttribute('aria-valuenow'), '1');
    assert.ok(await chart.evaluate(el => el === document.activeElement));
    await overview.getByRole('link', { name: spec.title }).click();
    assert.equal(await page.locator('#' + spec.id + ' .film-navigation [aria-current="page"]').innerText(), 'Analytics');
    const sample = {seq:1, seconds:30, covered:30, duration:136, bins:[0,1], stalls:0, failed:false, startup:100};
    assert.ok(store.recordAudience(spec.owner, spec.id, spec.revision, 'rent', 'retention-sample-01', JSON.stringify(sample)));
    await page.goto(origin + '/setup/dashboard?film=' + spec.id + '&tab=analytics&kind=rent');
    const retention = page.locator('.retention-chart');
    const plot = retention.getByRole('slider');
    const scene = retention.getByRole('combobox');
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await retention.evaluate(el => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight));
      await plot.click({position:{x:1, y:10}});
      assert.equal(await scene.inputValue(), '0');
      await plot.hover({position:{x:Math.floor((await plot.boundingBox()).width / 2), y:10}});
      assert.equal(await scene.inputValue(), '60');
      assert.equal(await plot.getAttribute('aria-valuetext'), '1:00 · 0%');
      assert.equal(await plot.locator('g.selected .bar-value').getAttribute('data-value'), '1:00 · 0%');
      await plot.press('Home');
      await plot.press('ArrowRight');
      assert.equal(await scene.inputValue(), '15');
      await plot.press('End');
      assert.equal(await scene.inputValue(), '135');
      await scene.selectOption('30');
      assert.equal(await plot.getAttribute('aria-valuetext'), '0:30 · 0%');
    }
  } finally { await page.close(); }
}

async function checkTouchHelp(page) {
  const context = await page.context().browser().newContext({hasTouch:true, viewport:{width:320,height:568},
    storageState:await page.context().storageState()});
  try {
    const phone = await context.newPage();
    await phone.goto(page.url());
    const overview = phone.locator('#overview');
    assert.ok(await overview.locator('[data-stat="processingFees"]').isVisible());
    const trigger = overview.getByRole('button', {name:'Help for Stripe fees',exact:true});
    const tip = phone.getByRole('tooltip');
    await trigger.tap();
    await tip.waitFor();
    const bounds = await tip.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y >= 0 && bounds.y + bounds.height <= 568);
    await trigger.tap();
    await tip.waitFor({state:'hidden'});
    await overview.getByRole('link', {name:'How these numbers are calculated'}).tap();
    await phone.locator('#dashboard-analytics h2').waitFor();
    assert.ok(phone.url().endsWith('/faq#dashboard-analytics'));
  } finally { await context.close(); }
}

async function checkThumbnailActions(form) {
  const preview = await form.locator('.thumbnail-preview').boundingBox();
  const actions = form.locator('.film-actions');
  const save = await actions.getByRole('button', { name: 'Save thumbnail' }).boundingBox();
  assert.ok(Math.abs(save.x - preview.x) < 1 && save.y >= preview.y + preview.height,
    'Thumbnail actions start below the preview at its left edge');
  const tops = await actions.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
  assert.deepEqual(tops, [save.y, save.y, save.y], 'All three thumbnail actions fit on one desktop row');
}

async function checkThumbnails(page, publicUrl, fixtureBucket) {
  const image = await sharp({ create: { width: 480, height: 480, channels: 3, background: '#526582' } })
    .composite([{input:{create:{width:240,height:480,channels:3,background:'#eeeeee'}},left:0,top:0}]).png().toBuffer();
  const posterUrl = publicUrl.replace('/embed/', '/film/') + '/thumbnail.jpg';
  const privateRoute = '/setup/thumbnail/' + publicUrl.split('/').pop();
  const form = page.getByRole('form', { name: 'Thumbnail for Projection test <first cut>', exact: true });
  const section = form.locator('..');
  await checkFieldHelp(form);
  const save = form.getByRole('button', { name: 'Save thumbnail' });
  assert.equal(await form.locator('input[type=password]').count(), 0);
  assert.equal(await section.getByText(/1920 × 1080/).count(), 0);
  await form.getByRole('button', {name:'Help for Thumbnail image',exact:true}).click();
  assert.match(await page.getByRole('tooltip').innerText(), /1920 × 1080.*8 MB/);
  await page.keyboard.press('Escape');
  await form.getByLabel('Thumbnail image').setInputFiles({ name: 'large.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(8 * 1024 ** 2 + 1) });
  await form.getByText('Choose a JPEG, PNG or WebP up to 8 MB.', { exact: true }).waitFor();
  assert.ok(await save.isDisabled());
  await form.getByLabel('Thumbnail image').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: image });
  await form.locator('canvas').waitFor();
  const desktopFile = await form.getByLabel('Thumbnail image').boundingBox();
  const desktopPreview = await form.locator('canvas').boundingBox();
  assert.ok(desktopFile.x >= desktopPreview.x + desktopPreview.width && desktopPreview.width <= 240);
  await save.click();
  await form.getByText('Thumbnail saved.', { exact: true }).waitFor();
  await checkThumbnailActions(form);
  assert.ok((await form.locator('.thumbnail-preview').boundingBox()).width <= 192);
  assert.equal(new URL(page.url()).pathname, '/setup/dashboard');
  const view = page.locator('.film-sharing iframe').contentFrame();
  await view.locator('video[poster]').waitFor();
  assert.ok(!(await view.locator('video').getAttribute('poster')).includes('cloudflare'));
  const first = await page.request.get(posterUrl);
  assert.equal(first.status(), 200);
  assert.equal((await sharp(await first.body()).metadata()).width, 480);
  await page.reload();
  await form.getByRole('button', { name: 'Adjust saved framing' }).click();
  const horizontal = form.getByLabel('Horizontal position');
  await form.locator('canvas').waitFor();
  assert.ok(await horizontal.isDisabled(), 'The full image width already fits');
  assert.ok(await save.isDisabled());
  await form.getByLabel('Zoom').fill('150');
  assert.ok(await save.isEnabled());
  await form.getByLabel('Zoom').fill('100');
  assert.ok(await save.isDisabled());
  await form.getByLabel('Zoom').fill('200');
  assert.ok(await horizontal.isEnabled());
  const sample = () => form.locator('canvas').evaluate(c => c.getContext('2d').getImageData(320,180,1,1).data[0]);
  await horizontal.fill('0');
  const leftPixel = await sample();
  await horizontal.fill('100');
  assert.notEqual(await sample(), leftPixel, 'Adjusting the saved crop redraws the live thumbnail');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.ok(await form.locator('.thumbnail-poster').isVisible());
  await form.getByRole('button', { name: 'Adjust saved framing' }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await form.locator('canvas').waitFor();
  assert.equal(await form.getByLabel('Zoom').inputValue(), '100');
  const mobileFile = await form.getByLabel('Thumbnail image').boundingBox();
  const mobilePreview = await form.locator('canvas').boundingBox();
  const mobileZoom = await form.getByLabel('Zoom').boundingBox();
  assert.ok(mobilePreview.y >= mobileFile.y + mobileFile.height && mobileZoom.y >= mobilePreview.y + mobilePreview.height);
  const overflow = await page.evaluate(() => [...document.querySelectorAll('main *')].filter(e =>
    e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map(e => e.tagName + '.' + e.className));
  assert.deepEqual(overflow, [], 'No dashboard controls extend beyond the mobile viewport');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (evidence) await section.screenshot({ path: path.join(evidence, 'thumbnail-editor-mobile.png') });
  await form.getByLabel('Zoom').fill('200');
  await save.click();
  await form.getByText('Thumbnail saved.', { exact: true }).waitFor();
  const cropped = await page.request.get(posterUrl);
  assert.equal((await sharp(await cropped.body()).metadata()).width, 240);
  await page.getByRole('button', { name: 'Unpublish film' }).click();
  await page.getByRole('button', { name: 'Publish film' }).waitFor();
  assert.equal((await page.request.get(posterUrl)).status(), 404);
  assert.equal((await page.request.get(new URL(privateRoute + '/source.jpg', page.url()).href)).status(), 200);
  await form.getByRole('button', { name: 'Adjust saved framing' }).click();
  await form.locator('canvas').waitFor();
  assert.equal(await form.getByLabel('Zoom').inputValue(), '200');
  page.once('dialog', dialog => dialog.accept());
  await form.getByRole('button', { name: 'Remove thumbnail' }).click();
  await form.getByText('Thumbnail removed.', { exact: true }).waitFor();
  assert.equal(fixtureBucket.objects.size, 0);
  await page.getByRole('button', { name: 'Publish film' }).click();
  await view.locator('video:not([poster])').waitFor();
  assert.equal((await page.request.get(posterUrl)).status(), 404);
  report.thumbnail = { oversizedFileRejected: true, firstPosterWidth: 480, reframedPosterWidth: 240,
    preservedFramingAfterReload: true, publicPosterRemoved: true };
}
async function openWorkspace(page, name) {
  if (await page.getByRole('heading', { name, exact: true, level: 1 }).isVisible()) return;
  const menu = page.locator('.workspace-nav select');
  await menu.waitFor({ state: 'attached' });
  if (await menu.isVisible()) await menu.selectOption({ Dashboard: '/setup/dashboard', Settings: '/setup/settings' }[name]);
  else await page.getByRole('navigation', {name:'Workspace navigation'}).getByRole('link', { name, exact: true }).click();
  await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
}

async function openSection(page, id) {
  await openWorkspace(page, 'Settings');
  const panel = page.locator('#' + id + '[role=tabpanel]');
  await panel.waitFor({ state: 'attached' });
  if (await panel.isVisible()) return;
  const select = page.locator('.workspace-sections select.dw-admin-mobile-tabs__control');
  if (await select.isVisible()) await select.selectOption(id);
  else await page.locator('#tab-' + id).click();
  await panel.waitFor();
}

async function checkSettingsFocus(page) {
  const originalSize = page.viewportSize();
  const coupons = page.locator('#coupons');
  const code = coupons.getByRole('form', { name: 'New coupon' }).getByLabel('Code', { exact: true });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ ...originalSize, width });
    await openSection(page, 'payments');
    await page.reload();
    await openSection(page, 'coupons');
    await code.waitFor();
    await page.waitForLoadState('load');
    assert.ok(!await coupons.evaluate(panel => panel.matches(':focus')), 'Opening Coupons must not focus the panel');
    await page.keyboard.press('Tab');
    assert.ok(await code.evaluate(field => field.matches(':focus-visible')));
  }
  await openSection(page, 'payments');
  await page.reload();
  await page.locator('#tab-payments').press('ArrowRight');
  await code.waitFor();
  await page.locator('#tab-coupons:focus-visible').waitFor();
  await page.keyboard.press('ArrowLeft');
  await page.locator('#tab-payments:focus-visible').waitFor();
  await page.goBack();
  await page.locator('#tab-coupons[aria-selected=true]:focus').waitFor();
  await page.goForward();
  await page.locator('#tab-payments[aria-selected=true]:focus').waitFor();
  await page.setViewportSize(originalSize);
}

async function finishStripe(page, mode, shouldResume) {
  await openSection(page, 'payments');
  const card = page.locator('#payments');
  const providerReturn = page.getByRole('link', { name: 'Return to Stream' });
  await card.locator(`button[name="mode"][value="${mode}"]`).click();
  if (mode !== 'existing') {
    const choice = page.getByLabel('Business country or region');
    assert.equal(await choice.inputValue(), '');
    await choice.selectOption(mode === 'new' ? 'CA' : 'FR');
    await page.getByRole('button', { name: 'Continue to Stripe' }).click();
  }
  await providerReturn.click();
  if (shouldResume) {
    await card.getByRole('button', { name: 'Continue Stripe setup' }).click();
    await providerReturn.click();
  }
  await card.locator('.provider-status').filter({ hasText: /^Connected$/ }).waitFor();
  assert.equal(await card.getByRole('link', { name: 'Reset Stripe connection' }).count(), 1);
  assert.equal(await card.getByRole('link', { name: /fees and payouts FAQ/ }).count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await card.getByRole('button', { name: 'Check Stripe status' }).click();
}

async function resetAndReconnect(page, owner, otherOwner, previewPath) {
  await openSection(page, 'payments');
  const { store } = setup;
  const { stripe: connected, r2, draft } = store.maker(owner);
  // The app is running in test mode. Give this filmmaker a distinct live
  // connection so a reset that accidentally clears both modes is observable.
  const live = { mode: 'live', accountId: 'acct_qaliveonly', status: 'ready' };
  assert.ok(store.claimAccount(owner, live.accountId, live.mode));
  connected.byMode.live = live;
  store.saveStripe(owner, connected);
  const otherMaker = store.maker(otherOwner);
  assert.equal(otherMaker.stripe.byMode.test.status, 'ready');
  const previousCalls = providerCalls;
  const card = page.locator('#payments');
  const reset = card.getByRole('link', { name: 'Reset Stripe connection', exact: true });
  const confirm = page.getByRole('button', { name: 'Reset Stripe connection', exact: true });

  await reset.click();
  assert.equal(new URL(page.url()).pathname, '/setup/stripe/reset');
  assert.equal(await confirm.evaluate(button => button.form.method), 'post');
  assert.equal(await confirm.evaluate(button => button.form.action), page.url());
  assert.ok(await page.getByText(/for sandbox payments/).isVisible());
  assert.ok(await page.getByText(/Your Stripe account stays open/).isVisible());
  await page.reload();
  assert.deepEqual(store.maker(owner).stripe, connected);
  await page.getByRole('link', { name: 'Cancel', exact: true }).click();
  await card.locator('.provider-status').filter({ hasText: /^Connected$/ }).waitFor();
  assert.deepEqual(store.maker(owner).stripe, connected);

  await reset.click();
  const olderTab = await page.context().newPage();
  await olderTab.goto(page.url());
  await confirm.click();
  await card.locator('.provider-status').filter({ hasText: /^Not connected$/ }).waitFor();
  await page.reload();
  for (const mode of ['new', 'existing']) {
    assert.ok(await card.locator(`button[name="mode"][value="${mode}"]`).isVisible());
  }
  const afterReset = store.maker(owner);
  assert.ok(!afterReset.stripe.byMode.test?.accountId);
  assert.deepEqual(afterReset.stripe.byMode.live, live);
  assert.deepEqual(afterReset.draft, draft);
  assert.deepEqual(afterReset.r2, r2);
  assert.deepEqual(store.maker(otherOwner), otherMaker);
  assert.equal(providerCalls, previousCalls, 'Reset with no unfinished checkouts does not call the provider');
  assert.equal(await page.locator('#storage .provider-status').textContent(), 'Connected');
  await openWorkspace(page, 'Dashboard');
  await page.locator('.dashboard-film > summary').click();
  const savedPreview = page.getByRole('link', { name: 'Watch private preview' });
  assert.equal(await savedPreview.getAttribute('href'), previewPath);
  await savedPreview.click();
  await page.waitForFunction(() => document.querySelector('video')?.duration === 10);
  await page.getByRole('link', { name: 'Back to film' }).click();

  await finishStripe(page, 'new', false);
  const reconnected = store.maker(owner).stripe.byMode;
  assert.equal(reconnected.test.status, 'ready');
  assert.notEqual(reconnected.test.accountId, connected.byMode.test.accountId);
  assert.deepEqual(reconnected.live, live);
  const [staleResponse] = await Promise.all([
    olderTab.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/setup/stripe/reset'),
    olderTab.getByRole('button', { name: 'Reset Stripe connection' }).click()
  ]);
  assert.equal(staleResponse.status(), 409, 'An older confirmation cannot reset the replacement seller');
  assert.deepEqual(store.maker(owner).stripe.byMode, reconnected);
  await olderTab.close();
  assert.deepEqual(store.maker(otherOwner), otherMaker);
  report.stripeReset = { confirmedAfterCancel: true, resetProviderCalls: 0, reconnected: true, staleConfirmationBlocked: true,
    preserved: ['live connection', 'other filmmaker', 'R2 connection', 'private film', 'draft'] };
}

async function confirmStorageAccess(form) {
  assert.equal(await form.locator('[name="storageAccess"]').inputValue(), 'uploads');
  await form.locator('[name="privateConfirmed"]').check();
  await form.locator('[name="uploadConsent"]').check();
}

async function submitKeyPair(form, key, buttonLabel, keyId = access) {
  await form.locator('[name="accessKeyId"]').fill(keyId);
  await form.locator('[name="secretAccessKey"]').fill(key);
  await confirmStorageAccess(form);
  await form.getByRole('button', { name: buttonLabel }).click();
}

async function checkBucketTokenLinks(page) {
  for (const [type, label] of [['account', 'Create an account token'], ['user', 'Create a user token']]) {
    const href = await page.getByRole('link', { name: label, exact: true }).getAttribute('href');
    assert.equal(href, `https://dash.cloudflare.com/${accountId}/r2/api-tokens/create?type=${type}`);
  }
  const instructions = await page.locator('main ol').innerText();
  assert.ok(instructions.includes('Object Read & Write') && instructions.includes('Apply to specific buckets only') && instructions.includes(bucket));
}

async function connectBucket(page, method, recover) {
  await openSection(page, 'storage');
  const card = page.locator('#storage');
  await checkFieldHelp(card);
  if (method !== 'manual') {
    const dashboard = await card.getByRole('link', { name: 'Open Cloudflare R2' }).getAttribute('href');
    assert.equal(new URL(dashboard).origin, 'https://dash.cloudflare.com');
    await card.getByLabel('Bucket dashboard URL').fill(bucketUrl);
    await card.getByRole('button', { name: 'Continue with this bucket' }).click();
    const token = page.getByLabel('R2 token value');
    await token.waitFor();
    await checkBucketTokenLinks(page);
    await checkFieldHelp(page.locator('main'));
    assert.equal(await token.getAttribute('type'), 'password');
    if (method === 'selected keys') {
      const form = page.locator('form').filter({ has: page.locator('[name="accessKeyId"]') });
      assert.equal(await form.locator('[name="bucketUrl"]').inputValue(), bucketUrl);
      await submitKeyPair(form, secret, 'Connect with access keys');
    } else {
      const form = page.locator('form').filter({ has: token });
      async function submitToken(value) {
        await token.fill(value);
        await confirmStorageAccess(form);
        await form.getByRole('button', { name: 'Connect private bucket' }).click();
      }
      if (recover) {
        await submitToken('invalidsyntheticbucketreadtoken'.repeat(2));
        await page.getByRole('alert').waitFor();
        assert.equal(await token.inputValue(), '');
        assert.ok((await page.locator('main').innerText()).includes(bucket));
      }
      await submitToken(readToken);
    }
  } else {
    async function fill(token) {
      await card.locator('[name="accountId"]').fill(accountId);
      await card.locator('[name="bucket"]').fill(bucket);
      const form = card.locator('form').filter({ has: page.locator('[name="accessKeyId"]') });
      await submitKeyPair(form, token, 'Connect private bucket');
    }
    if (recover) {
      await fill('intentionally-wrong-fixture-key');
      await page.getByRole('alert').waitFor();
      assert.equal(await card.locator('[name="secretAccessKey"]').inputValue(), '');
      assert.equal(await card.locator('[name="accessKeyId"]').inputValue(), '');
      assert.equal(await card.locator('[name="bucket"]').inputValue(), bucket);
      assert.equal(await card.locator('[name="accountId"]').inputValue(), accountId);
    }
    await fill(secret);
  }
  await card.locator('.provider-status').filter({ hasText: /^Connected$/ }).waitFor();
  await card.getByRole('heading', { name: /automatic reporting/i }).waitFor();
  assert.ok(await card.getByRole('link', { name: 'Skip for now' }).isVisible());
  const markup = await page.content();
  assert.ok([secret, access, readToken].every(value => !markup.includes(value)), 'Credentials stay out of rendered HTML');
}

async function replaceBucketKey(page, owner) {
  const storage = page.locator('#storage');
  await storage.getByRole('link', { name: 'Use a different bucket' }).click();
  await storage.getByLabel('Bucket dashboard URL').waitFor();
  await page.reload();
  await storage.getByRole('link', { name: 'Cancel bucket change' }).click();
  assert.equal(await storage.getByLabel('Bucket dashboard URL').count(), 0);
  await storage.getByRole('link', { name: 'Replace R2 key' }).click();
  await page.getByRole('heading', { name: 'Replace R2 key' }).waitFor();
  await checkBucketTokenLinks(page);
  const token = page.getByLabel('R2 token value');
  const form = page.locator('form').filter({ has: token });
  assert.equal(await form.locator('[name=bucketUrl]').inputValue(), bucketUrl);
  assert.equal(await page.locator('[name=accountId], input[type=url]').count(), 0);
  const active = setup.store.maker(owner).r2;
  const previous = setup.store.uploadCredentials(owner, active);
  await token.fill('invalidsyntheticreplacementtoken'.repeat(2));
  await confirmStorageAccess(form);
  await form.getByRole('button', { name: 'Save replacement key' }).click();
  await page.getByRole('alert').waitFor();
  assert.deepEqual(setup.store.uploadCredentials(owner, active), previous);
  assert.equal(await token.inputValue(), '');
  const pair = page.locator('form').filter({ has: page.locator('[name=accessKeyId]') });
  await submitKeyPair(pair, secret, 'Save replacement key', replacementId);
  await storage.getByRole('link', { name: 'Replace R2 key' }).waitFor();
  assert.deepEqual(setup.store.maker(owner).r2, active);
  assert.deepEqual(setup.store.uploadCredentials(owner, active), { ...previous, accessKeyId: replacementId });
  report.keyReplacement = { keptBucket: true, rejectedKeyPreservedAccess: true, savedKeyPair: true, separateBucketChoice: true };
}

async function registerFilm(page, shouldRecover, origin, owner) {
  await openWorkspace(page, 'Dashboard');
  await page.getByRole('link', { name: 'Add a film' }).click();
  const section = page.locator('#film');
  assert.equal(await section.getByLabel('Video file').count(), 0);
  assert.equal(await section.locator('[name="objectKey"]').count(), 0);
  const poster = section.frameLocator('.poster-preview');
  await section.locator('.poster-preview').scrollIntoViewIfNeeded();
  await poster.locator('body[data-poster=broadside] #film-title').waitFor();
  if (shouldRecover) await checkPosterWorkspace(page, section.locator('.poster-workspace'));
  await section.getByLabel('Film title').fill('Draft title');
  await section.getByLabel('Poster template').selectOption('marquee');
  await poster.locator('body[data-poster=marquee] #film-title').waitFor();
  assert.equal(await poster.locator('#film-title').textContent(), 'Draft title');
  await section.locator('[name="rightsAccepted"]').check();
  await section.getByRole('button', { name: 'Confirm rights and continue' }).click();
  assert.equal(await section.getByLabel('Film title').inputValue(), 'Draft title');
  await poster.locator('body[data-poster=marquee] #film-title').waitFor();
  async function chooseBucketVideo(key) {
    const object = section.getByLabel('Video in your bucket');
    if (key === savedKey && !await object.locator('option').evaluateAll((options, key) => options.some(o => o.value === key), key)) {
      await section.getByRole('button', {name:'Load more files'}).click();
    }
    await object.selectOption(key);
  }
  await section.getByLabel('Film title').fill('Projection test <first cut>');
  if (shouldRecover) {
    await section.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, origin, owner);
    await openWorkspace(page, 'Dashboard');
    await page.getByRole('link', { name: 'Continue film draft' }).click();
    assert.equal(await section.getByLabel('Film title').inputValue(), 'Projection test <first cut>');
    await poster.locator('body[data-poster=marquee] #film-title').waitFor();
    await chooseBucketVideo('Incorrect/Short film.mp4');
    await section.getByRole('button', { name: 'Check film and create preview' }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await section.getByLabel('Film title').inputValue(), 'Projection test <first cut>');
    assert.equal(await section.getByLabel('Video in your bucket').inputValue(), 'Incorrect/Short film.mp4');
  }
  await chooseBucketVideo(savedKey);
  if (shouldRecover) {
    const picker = section.getByLabel('Video in your bucket');
    assert.equal(await picker.locator('option[value="art/poster.jpg"]').count(),0);
    await section.getByLabel('Show all files').check();
    await chooseBucketVideo('art/poster.jpg');
    await section.getByRole('button', {name:'Preview selected video'}).click();
    await section.locator('[data-file-status]').filter({hasText:'This preview could not be prepared'}).waitFor();
    await chooseBucketVideo(extensionlessKey);
    await section.getByRole('button', {name:'Preview selected video'}).click();
    await section.locator('[data-file-preview]').waitFor({ state:'visible' });
    await page.waitForFunction(() => document.querySelector('[data-file-preview]')?.readyState >= 2);
    await poster.locator('video[poster^="blob:"]').waitFor();
    assert.ok(await section.locator('[data-file-preview]').evaluate(video => video.duration > 0 && video.duration <= 3.1));
  }
  await section.getByRole('button', { name: 'Check film and create preview' }).click();
  const preview = page.getByRole('link', { name: 'Watch private preview' });
  await preview.waitFor();
  assert.ok(await page.locator('.dashboard-film > summary').getByText('Projection test <first cut>', { exact: true }).isVisible());
  await page.frameLocator('.poster-preview').locator('body[data-poster=marquee] #film-title').waitFor();
  return preview.getAttribute('href');
}

async function checkFilmUpload(page, movies) {
  await page.getByRole('link', { name: 'Add a film' }).click();
  const section = page.locator('#film');
  const video = section.getByLabel('Video file');
  assert.equal(await video.count(), 0);
  await section.locator('[name="rightsAccepted"]').check();
  await section.getByRole('button', { name: 'Confirm rights and continue' }).click();
  const title = 'Uploaded second screening';
  await section.getByLabel('Film title').fill(title);
  const clip = await readFile(fixture);
  // A standard MP4 free-space box lets the tiny synthetic film exercise two
  // upload parts without changing its tracks or generating a longer film.
  const padding = Buffer.alloc(Math.max(8, 8 * 1024 ** 2 + 4096 - clip.length));
  padding.writeUInt32BE(padding.length);
  padding.write('free', 4);
  const original = Buffer.concat([clip, padding]);
  await video.setInputFiles({ name: 'second screening.mp4', mimeType: 'video/mp4', buffer: original });
  await section.frameLocator('.poster-preview').locator('video[poster^="blob:"]').waitFor();
  await section.getByRole('button', { name: 'Check film and create preview' }).click();
  const card = page.locator('.dashboard-film').filter({ has: page.getByText(title, { exact: true }) });
  await card.waitFor();
  assert.equal(movies.objects.size, 1);
  const [[key, object]] = movies.objects;
  assert.match(key, /^stream-films\/[a-f\d-]{36}\.mp4$/);
  assert.ok(original.equals(object.data), 'The private bucket contains the exact selected MP4');
  assert.deepEqual(movies.calls.filter(call => call.method === 'PUT').map(call => call.query.get('partNumber')), ['1', '2']);
  await card.getByRole('link', { name: 'Watch private preview' }).click();
  await page.waitForFunction(() => document.querySelector('video')?.duration === 10);
  await page.getByRole('link', { name: 'Back to film' }).click();
  const editor = card.locator('.thumbnail-editor');
  const otherCard = page.locator('.dashboard-film').filter({ hasText: 'Projection test <first cut>' });
  const other = otherCard.locator('.thumbnail-editor');
  await editor.waitFor();
  assert.equal(await page.locator('.thumbnail-editor').count(), 2);
  const image = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#896c50' } }).png().toBuffer();
  await editor.getByLabel('Thumbnail image').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: image });
  await editor.locator('canvas').waitFor();
  await card.frameLocator('.poster-preview').locator('video[poster^="blob:"]').waitFor();
  await editor.getByRole('button', { name: 'Save thumbnail' }).click();
  await editor.getByText('Thumbnail saved.', { exact: true }).waitFor();
  assert.equal(await otherCard.getAttribute('open'), null);
  assert.ok(await card.locator('.thumbnail-poster').isVisible());
  assert.equal(await card.frameLocator('.poster-preview').locator('video[poster^="/setup/thumbnail/"]').getAttribute('poster'), await card.locator('.thumbnail-poster').getAttribute('src'));
  await otherCard.locator('summary').first().click();
  assert.equal(await card.getAttribute('open'), null);
  assert.ok(await other.getByRole('button', { name: 'Save thumbnail' }).isDisabled());
  assert.ok(await otherCard.locator('.thumbnail-poster').isHidden());
  assert.ok(original.equals(object.data), 'A poster edit leaves the uploaded film intact');
  report.filmUpload = { parts: 2, bytes: object.data.length, privatePreviewSeconds: 10, thumbnailIsolated: true };
}

async function checkSubtitleKeyboard(browser) {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await page.setContent(subtitleEditor({ id: 'festival', revision: 1 }, 'fixture'));
    await page.getByLabel('Track label').focus();
    await page.keyboard.type('Cymraeg');
    await page.keyboard.press('Tab');
    assert.ok(await page.getByLabel('Language').evaluate(el => el === document.activeElement));
    await page.keyboard.type('cy-GB');
    await page.keyboard.press('Tab');
    assert.equal(await page.getByLabel('Language').inputValue(), 'cy-GB');
    assert.ok(await page.getByLabel('Track type').evaluate(el => el === document.activeElement));
    assert.equal(await page.getByLabel('Track label').inputValue(), 'Cymraeg');
  } finally {
    await page.close();
  }
}

async function uploadSdh(page) {
  const upload = page.locator('.subtitle-editor > form:visible').first();
  const help = page.getByRole('button',{name:'Help for SRT subtitles',exact:true}).first();
  await help.click();
  assert.match(await page.getByRole('tooltip').innerText(), /UTF-8.*512 KiB/);
  await page.keyboard.press('Escape');
  await upload.getByLabel('Track label').fill('English SDH');
  const language = upload.getByLabel('Language');
  await language.fill('es-MX');
  assert.equal(await upload.locator('[data-track-language]').innerText(), 'Spanish (Mexico) · es-MX');
  await language.fill('cy-GB');
  assert.equal(await upload.locator('[data-track-language]').textContent(), '');
  assert.equal(await upload.getByLabel('Track label').inputValue(), 'English SDH');
  await language.fill('en');
  await upload.getByLabel('Track type').selectOption('captions');
  await upload.getByLabel('SRT file').setInputFiles({name:'captions.srt',mimeType:'text/plain',
    buffer:Buffer.from('1\n00:00:01,000 --> 00:00:15,000\n[Footsteps]')});
  await upload.getByRole('button',{name:'Save subtitles'}).click();
  await upload.locator('legend').filter({ hasText: /^English SDH · en$/ }).waitFor();
  const save = upload.getByRole('button', {name:'Save subtitles'});
  assert.ok(await save.isDisabled());
  await upload.getByLabel('Track label').fill('English');
  assert.ok(await save.isEnabled());
  await upload.getByLabel('Track label').fill('English SDH');
  assert.ok(await save.isDisabled());
  const replacement = upload.getByLabel('Replace SRT file');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), replacement.click()]);
  await picker.setFiles({name:'captions.srt', mimeType:'text/plain', buffer:Buffer.from('Replacement')});
  assert.equal(await upload.locator('[data-filename]').textContent(), 'captions.srt');
  assert.ok(await save.isEnabled());
  await replacement.setInputFiles([]);
  assert.ok(await save.isDisabled());
  await upload.getByRole('button', {name:'Add track'}).click();
  const extra = upload.locator('.subtitle-row').last();
  await extra.getByLabel('Track label').fill('Temporary');
  await extra.getByRole('button', {name:'Remove', exact:true}).click();
  assert.ok(await save.isDisabled());
  await upload.getByRole('button', {name:'Add track'}).click();
  await extra.getByLabel('Track label').fill('French');
  await extra.getByLabel('Language').fill('fr');
  await extra.getByLabel('SRT file').setInputFiles({name:'french.srt',mimeType:'text/plain',
    buffer:Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nBonjour')});
  await save.click();
  await upload.locator('legend').filter({ hasText: /^French · fr$/ }).waitFor();
  await extra.getByLabel('Track label').fill('Français');
  await save.click();
  await upload.locator('legend').filter({ hasText: /^Français · fr$/ }).waitFor();
  const first = upload.locator('.subtitle-row').first();
  await extra.getByRole('button', {name:'Move track up'}).click();
  assert.ok(await save.isEnabled());
  await first.getByRole('button', {name:'Move track down'}).click();
  assert.ok(await save.isDisabled());
  await extra.getByRole('button', {name:'Move track up'}).click();
  await save.click();
  await upload.getByText('Subtitles saved.', {exact:true}).waitFor();
  await page.reload();
  assert.equal(await first.getByLabel('Track label').inputValue(), 'Français');
  await first.getByRole('button', {name:'Remove',exact:true}).click();
  await save.click();
  await upload.getByText('Subtitles saved.', {exact:true}).waitFor();
  assert.equal(await upload.locator('.subtitle-row').count(), 1);
}

async function checkPosterWorkspace(page, workspace) {
  const viewport = page.viewportSize();
  const poster = workspace.locator('.poster-pane');
  const fields = workspace.locator('.poster-fields');
  async function checkTemplate() {
    const select = poster.getByLabel('Poster template', { exact: true });
    const picker = await select.boundingBox();
    const frame = await poster.locator('.poster-preview').boundingBox();
    assert.ok(picker.y + picker.height <= frame.y && Math.abs(picker.x - frame.x) < 1 &&
      Math.abs(picker.width - frame.width) < 1, 'The template selector aligns with the preview below it');
    assert.ok(await select.evaluate(el => el.form === el.closest('.poster-workspace').querySelector('[data-poster-form]')));
  }
  await page.setViewportSize({width: 1024, height: 740});
  await fields.locator('button:visible').last().scrollIntoViewIfNeeded();
  await checkTemplate();
  const [left, right] = await Promise.all([poster.boundingBox(), fields.boundingBox()]);
  assert.ok(left.x + left.width <= right.x, 'The desktop poster sits beside the fields');
  assert.ok(left.y < 740 && left.y + left.height > 0, 'The poster stays visible at the end of the form');
  await page.setViewportSize({width: 390, height: 740});
  await checkTemplate();
  const stacked = await workspace.evaluate(el =>
    el.querySelector('.poster-pane').getBoundingClientRect().bottom <= el.querySelector('.poster-fields').getBoundingClientRect().top + 1);
  assert.ok(stacked, 'Narrow screens use one column');
  await page.setViewportSize(viewport);
}

async function checkTabPosition(page, nav, name, width) {
  const viewport = page.viewportSize();
  await page.setViewportSize({width, height: 960});
  // Start away from the default fragment position. A short last panel
  // would normally pull the navigation down to the bottom of the page.
  await nav.evaluate(el => scrollBy(0, el.getBoundingClientRect().top - 170));
  const before = (await nav.boundingBox()).y;
  const link = nav.locator('.tab-bar a').filter({hasText: name});
  const url = await link.evaluate(el => el.href);
  const select = nav.locator('select');
  if (await select.isVisible()) await select.selectOption(url);
  else await link.click();
  await page.waitForURL(url, {waitUntil: 'load'});
  const check = async () => {
    assert.equal(await link.getAttribute('aria-current'), 'page');
    const after = (await nav.boundingBox()).y;
    assert.ok(Math.abs(after - before) <= 1, `${name} moved from ${before} to ${after} at ${width}px`);
  };
  await check();
  if (name === 'Price') {
    await page.reload();
    await check();
  }
  await page.setViewportSize(viewport);
}

async function checkArchive(page, id, kind) {
  const active = page.locator('#' + kind + 's #' + id);
  const archived = page.locator('#archive #' + id);
  await active.getByRole('button', {name: 'Archive ' + kind}).click();
  const restore = archived.getByRole('button', {name: 'Restore ' + kind});
  await restore.waitFor();
  await page.reload();
  await restore.waitFor();
  assert.equal(await active.count(), 0);
  assert.equal(await archived.getByRole('link', {name: 'Price'}).count(), 0);
  await restore.click();
  await active.getByRole('button', {name: 'Archive ' + kind}).waitFor();
  assert.match(await active.locator('summary').first().innerText(), /Private|Draft/);
  assert.equal(await archived.count(), 0);
}

async function checkProgramEditor(page) {
  assert.equal(await page.locator('#films').getByRole('button', {name:'Create program'}).count(), 0);
  await page.locator('#programs button.primary').filter({hasText:'Create program'}).click();
  const programCard = page.locator('#programs .dashboard-film[open]');
  const form = programCard.locator('.program-editor');
  await page.waitForLoadState('domcontentloaded');
  await checkFieldHelp(form);
  const saveDraft = form.getByRole('button', {name:'Save draft'});
  const publish = programCard.getByRole('button',{name:'Publish program',exact:true});
  assert.ok(await saveDraft.isDisabled());
  await publish.click();
  assert.ok(await form.getByLabel('Program title').evaluate(input => input === document.activeElement));
  await form.getByLabel('Program title').fill('Title');
  await publish.click();
  assert.match(await form.getByRole('alert').textContent(), /two films/);
  await form.getByLabel('Program title').fill('');
  assert.ok(await saveDraft.isDisabled());
  const previewLength = form.getByLabel('Free preview (seconds)');
  assert.equal(await previewLength.getAttribute('max'), '180');
  await previewLength.fill('180');
  await checkPosterWorkspace(page, programCard.locator('.poster-workspace'));
  await form.getByLabel('Program title').fill('Two projections');
  const poster = programCard.frameLocator('.poster-preview');
  assert.equal(await poster.locator('#film-title').innerText(), 'TWO PROJECTIONS');
  await programCard.getByLabel('Poster template').selectOption('marquee');
  assert.equal(await poster.locator('#film-title').innerText(), 'Two projections');
  await form.getByLabel('Curated by').fill('Maya & Lee');
  assert.equal(await poster.locator('#poster-byline').textContent(), 'Curated by Maya & Lee');
  await page.setViewportSize({width:320,height:780});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'program editor fits a narrow phone');
  await page.setViewportSize({width:1024,height:840});
  const first = 'Projection test <first cut>', second = 'Uploaded second screening';
  const choices = form.locator('.program-lineup [data-empty-order] + .program-choices');
  assert.equal(await form.getByText('Films to add', {exact:true}).count(), 0);
  assert.equal(await poster.locator('.program-row-title').count(), 0);
  await choices.getByRole('checkbox', {name:first,exact:true}).check();
  assert.deepEqual(await poster.locator('.program-row-title').allTextContents(), [first]);
  await form.getByRole('checkbox', {name:first,exact:true}).uncheck();
  assert.ok(await form.getByText('Choose at least two films below.').isVisible());
  await choices.getByRole('checkbox', {name:first,exact:true}).check();
  await form.getByRole('checkbox', {name:second,exact:true}).check();
  await form.getByRole('button', {name:'Move ' + second + ' up'}).click();
  const source = form.locator('[data-slot=films] li').first();
  assert.equal(await source.locator('label span').innerText(), second);
  assert.equal(await poster.locator('video[poster]').getAttribute('poster'), await source.getAttribute('data-artwork'));
  assert.deepEqual(await poster.locator('.program-row-title').allTextContents(), [second, first]);
  assert.ok(await poster.locator('.program-still').first().isVisible());
  const max = Math.min(180, Math.floor(Number(await source.getAttribute('data-duration'))) - 1);
  assert.equal(await previewLength.getAttribute('max'), String(max));
  assert.ok(Number(await previewLength.inputValue()) <= max);
  const programId = await programCard.getAttribute('id');
  await previewLength.fill('4');
  await form.getByRole('button', {name:'Save draft'}).click();
  await page.getByRole('link', {name:'Price', exact:true}).click();
  await page.waitForLoadState('domcontentloaded');
  const savePrices = programCard.getByRole('button', {name:'Save prices'});
  assert.ok(await savePrices.isDisabled());
  await programCard.getByLabel('Rental price (USD)').fill('4');
  assert.ok(await savePrices.isEnabled());
  await programCard.getByLabel('Rental price (USD)').fill('0.990');
  assert.ok(await savePrices.isDisabled());
  await programCard.getByLabel('Rental price (USD)').fill('4');
  await programCard.getByLabel('Purchase (USD)', {exact:true}).fill('');
  await programCard.getByRole('button', {name:'Save prices'}).click();
  await programCard.getByRole('link', {name:'Details', exact:true}).click();
  await form.getByRole('button', {name:'Add a new opening video'}).click();
  await page.getByRole('heading', {name:'Add opening video'}).waitFor();
  await page.locator('[name=rightsAccepted]').check();
  await page.getByRole('button', {name:'Confirm rights and continue'}).click();
  await page.getByRole('link', {name:'Back to program'}).click();
  await form.getByRole('button', {name:'Add a new opening video'}).click();
  async function uploadOpening(title, name) {
    await page.getByLabel('Video title').fill(title);
    await page.getByLabel('Video file').setInputFiles({name, mimeType:'video/mp4', buffer:await readFile(fixture)});
    await page.getByRole('button', {name:'Add video to program'}).click();
    // This step includes a multipart upload and media inspection before navigation.
    try { await form.waitFor({ timeout: 30_000 }); } catch (error) {
      const status = await page.locator('[data-upload-status], [role=alert]').allTextContents();
      throw Error(error.message + ' Upload status: ' + status.join(' '));
    }
  }
  await uploadOpening('Meet the director', 'opening.mp4');
  assert.equal(await form.locator('select[name=opening] option:checked').textContent(), 'Meet the director');
  assert.deepEqual(await form.locator('[data-slot]').evaluateAll(slots => slots.map(slot => slot.dataset.slot)), ['opening','films','closing']);
  const intro = await form.locator('select[name=opening]').inputValue();
  assert.equal(await form.locator('.program-library li:visible').filter({hasText:'Meet the director'}).count(), 0);
  // Reassign an extra. It should appear in exactly one slot and never as a selectable main film.
  await form.getByLabel('Opening video', {exact:true}).selectOption('');
  assert.equal(await form.locator('.program-choices').getByText('Meet the director').count(),0);
  await form.getByLabel('Closing video', {exact:true}).selectOption(intro);
  assert.equal(await form.locator('select[name=closing] option:checked').textContent(), 'Meet the director');
  assert.equal(await form.locator('.program-library li:visible').filter({hasText:'Meet the director'}).count(), 0);
  await form.getByLabel('Closing video', {exact:true}).selectOption('');
  await form.getByLabel('Opening video', {exact:true}).selectOption(intro);
  await form.getByLabel('Preview video').selectOption({label:'Meet the director'});
  const captions = await page.context().newPage();
  await captions.goto(page.url());
  await uploadSdh(captions);
  assert.equal(new URL(captions.url()).pathname, '/setup/dashboard');
  await captions.close();
  await form.getByLabel('Opening title in this program').fill('Before the screening');
  await form.getByLabel('Curated by').fill('Maya & Lee');
  const img = await sharp({create:{width:320,height:180,channels:3,background:'#898989'}}).jpeg().toBuffer();
  await programCard.getByLabel('Thumbnail image').setInputFiles({name:'program.jpg',mimeType:'image/jpeg',buffer:img});
  await programCard.locator('.thumbnail-editor canvas').waitFor();
  await page.getByRole('button',{name:'Save thumbnail'}).click();
  await page.getByText('Thumbnail saved.',{exact:true}).waitFor();
  await checkThumbnailActions(programCard.locator('.thumbnail-editor'));
  await programCard.getByRole('button', {name:'Save and preview'}).click();
  await page.waitForFunction(() => document.querySelector('video')?.duration === 4);
  await page.locator('video').evaluate(video=>{video.textTracks[0].mode='showing';});
  await page.waitForFunction(()=>document.querySelector('video').textTracks[0]?.cues?.[0]?.endTime === 4);
  const entry = page.locator('.private-lineup li').first();
  assert.equal(await entry.locator('h3').innerText(), 'Before the screening');
  assert.match(await entry.locator('.program-runtime').innerText(), /^Opening · /);
  assert.equal(await page.locator('.private-lineup details').count(),0);
  await page.getByRole('link',{name:'Back to program'}).click();
  await page.waitForLoadState('domcontentloaded');
  assert.ok(await saveDraft.isDisabled());
  const actions = programCard.locator('.title-actions');
  const tops = await actions.locator('a:visible,button:visible').evaluateAll(items => items.map(i=>i.offsetTop));
  assert.equal(tops.length, 3);
  assert.equal(new Set(tops).size, 1);
  const rights = form.locator('[name=rightsAccepted]');
  const help = await rights.getAttribute('aria-describedby');
  await publish.click();
  assert.ok(await rights.evaluate(input => input === document.activeElement));
  assert.equal(await rights.getAttribute('aria-invalid'), 'true');
  const warning = form.getByRole('alert');
  assert.match(await warning.textContent(), /permission/);
  assert.equal(await rights.getAttribute('aria-describedby'), await warning.getAttribute('id'));
  await programCard.getByLabel('Poster template').selectOption('broadside');
  assert.ok(await saveDraft.isEnabled());
  await programCard.getByLabel('Poster template').selectOption('marquee');
  assert.ok(await saveDraft.isDisabled());
  await rights.check();
  assert.equal(await rights.getAttribute('aria-invalid'), null);
  assert.equal(await rights.getAttribute('aria-describedby'), help);
  assert.equal(await warning.count(), 0);
  assert.ok(await saveDraft.isEnabled());
  await programCard.getByRole('button',{name:'Publish program',exact:true}).click();
  const card = page.locator('#programs details.dashboard-film').first();
  await card.getByRole('heading',{name:'Embed this program'}).waitFor();
  await page.waitForLoadState('domcontentloaded');
  assert.ok(await card.getByRole('button',{name:'Publish changes'}).isDisabled());
  for (const header of [page.locator('#films .dashboard-film > summary').first(), card.locator(':scope > summary')]) {
    await header.hover();
    const corners = await header.evaluate(el => {
      const style = getComputedStyle(el), parent = getComputedStyle(el.parentElement);
      return { top:parseFloat(style.borderTopLeftRadius), bottom:parseFloat(style.borderBottomLeftRadius),
        inside:parseFloat(parent.borderTopLeftRadius) - parseFloat(parent.borderLeftWidth), open:el.parentElement.open };
    });
    assert.ok(corners.inside > 0);
    assert.equal(corners.top,corners.inside);
    assert.equal(corners.bottom,corners.open ? 0 : corners.inside);
  }
  const preview = card.locator('.film-sharing iframe');
  assert.deepEqual(new URL(await preview.getAttribute('src')).searchParams.get('show').split(','), ['synopsis','byline','credits','message']);
  const posterStyle = card.getByLabel('Poster style');
  assert.equal(await posterStyle.inputValue(), 'marquee');
  const withoutOverrides = new URL(await preview.getAttribute('src'));
  withoutOverrides.search = '';
  assert.match(await (await page.request.get(withoutOverrides.href)).text(), /data-poster="marquee"/);
  await posterStyle.selectOption('broadside');
  const programFrame = preview.contentFrame();
  await programFrame.locator('body[data-poster=broadside] .poster-head #film-title').waitFor();
  await programFrame.getByText('Curated by Maya & Lee', {exact:true}).waitFor();
  await programFrame.getByText('A film by Ada & Jo', {exact:true}).waitFor();
  await checkBillingWidth(programFrame);
  await card.getByRole('checkbox', {name:'Bylines'}).uncheck();
  await programFrame.getByText('Curated by Maya & Lee', {exact:true}).waitFor({state:'detached'});
  assert.equal(await programFrame.locator('.member-byline').count(), 0);
  const embedUrl = await preview.getAttribute('src');
  const publishedBuy = async () => {
    const response = await page.request.get(embedUrl);
    assert.equal(response.status(),200);
    return /data-buy="([^"]*)"/.exec(await response.text())[1];
  };
  const pricing = card.getByRole('complementary',{name:'Unpublished pricing'});
  assert.equal(await publishedBuy(),'');
  await checkTabPosition(page, card.locator('.film-navigation'), 'Screening Links', 390);
  assert.ok(await card.getByLabel('Link name').isVisible());
  assert.equal(await card.getByRole('heading',{name:'Screening links',exact:true}).count(),0);
  await checkTabPosition(page, card.locator('.film-navigation'), 'Price', 1280);
  const purchase = card.getByLabel('Purchase (USD)', {exact:true});
  const weight = field => field.evaluate(el => getComputedStyle(el.labels[0]).fontWeight);
  assert.equal(await weight(purchase), await weight(card.getByLabel('Rental price (USD)')));
  await purchase.fill('10');
  await card.getByRole('button',{name:'Save prices'}).click();
  await card.getByRole('link',{name:'Details',exact:true}).click();
  await pricing.waitFor();
  assert.equal(await pricing.locator('p').first().innerText(),'Published Rent $4.00 for 48 hours');
  assert.match(await pricing.locator('p').nth(1).innerText(),/Buy for \$10\.00 with ZIP download/);
  assert.equal(await publishedBuy(),'','a draft cannot start a public purchase');
  await pricing.getByRole('link',{name:'Preview saved draft'}).click();
  await page.getByText(/Buy for \$10\.00 with ZIP download/).waitFor();
  await page.getByRole('link',{name:'Back to program'}).click();
  await programCard.getByRole('button',{name:'Publish changes'}).click();
  await card.getByRole('heading',{name:'Published embed preview'}).waitFor();
  assert.equal(await publishedBuy(),'1000','an existing embed gets the published download price');
  assert.equal(await pricing.count(),0,'no pending prices after publication');
  for (const input of await card.locator('.film-sharing').getByRole('checkbox').all()) await input.uncheck();
  await checkFieldHelp(card);
  assert.match(await card.getByLabel('Embed code').inputValue(),/show=none/);
  for (const width of [320, 1024]) {
    await page.setViewportSize({width,height:840});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.equal(await page.locator('#films .film-title').allTextContents().then(names => names.includes('Meet the director')), false);
  await page.getByRole('button',{name:'Add a film',exact:true}).waitFor();
  assert.equal(await card.getByRole('link',{name:'Edit program'}).count(), 0);
  assert.equal(await form.getByLabel('Opening title in this program').inputValue(), 'Before the screening');
  await form.getByRole('button',{name:'Replace opening video'}).click();
  await page.locator('[name=rightsAccepted]').check();
  await page.getByRole('button',{name:'Confirm rights and continue'}).click();
  await uploadOpening('Replacement introduction', 'replacement.mp4');
  assert.equal(await form.getByLabel('Preview video').locator('option:checked').textContent(), 'Replacement introduction');
  assert.equal(await form.getByLabel('Opening video',{exact:true}).locator('option').filter({hasText:'Meet the director'}).count(),0);
  await form.getByRole('button',{name:'Remove opening'}).click();
  await page.getByText('Video removed from the draft. The original stays in your bucket.',{exact:true}).waitFor();
  assert.equal(await form.getByLabel('Opening video',{exact:true}).inputValue(),'');
  assert.equal(await form.getByLabel('Preview video').inputValue(),'');
  assert.equal(await form.getByLabel('Opening video',{exact:true}).locator('option').filter({hasText:'Replacement introduction'}).count(),0);
  await card.locator(':scope > summary').filter({hasText:'Published'}).waitFor();
  await card.getByRole('button',{name:'Unpublish program'}).click();
  await card.getByText(/Draft · 2 films/).waitFor();
  await checkArchive(page, programId, 'program');
  report.programEditor = { orderedFilms:2, privateOpeningUpload:true, renameReplaceRemove:true, roundedHover:true, privatePreviewSeconds:4, programArtwork:true, publishedAndWithdrawn:true };
}

async function checkLegacyBucketUpgrade(page, owner) {
  // Before uploads, a saved bucket configuration had no upload flag.
  setup.store.saveBucket(owner, { accountId, bucket, jurisdiction: 'default',
    accessKeyId: '5'.repeat(32), secretAccessKey: '6'.repeat(64) });
  await openWorkspace(page, 'Dashboard');
  const card = page.locator('.dashboard-film');
  await card.locator('summary').first().click();
  assert.equal(await card.locator('.thumbnail-editor').count(), 0);
  await card.getByRole('link', { name: 'Enable uploads for this bucket' }).click();
  const token = page.getByLabel('R2 token value');
  const form = page.locator('form').filter({ has: token });
  assert.equal(await form.locator('[name="bucketUrl"]').inputValue(), bucketUrl);
  await token.fill(readToken);
  await confirmStorageAccess(form);
  await form.getByRole('button', { name: 'Connect private bucket' }).click();
  await card.getByLabel('Thumbnail image').waitFor();
  assert.equal(new URL(page.url()).hash, '#thumbnail-' + await card.getAttribute('id'));
  assert.equal(await card.locator('input[type=password]').count(), 0);
  report.legacyBucketUpgrade = true;
}

try {
  // All provider behavior in this rehearsal is injected. Fail on any attempt
  // to call a provider directly, including one whose failure the app handles.
  let outboundRequests = 0;
  globalThis.fetch = async () => {
    outboundRequests++;
    throw new Error('Outbound network calls are disabled in the setup rehearsal');
  };
  if (evidence) await mkdir(evidence, { recursive: true, mode: 0o700 });
  const generated = spawnSync(process.execPath, ['scripts/fixture.js', fixture], { stdio: 'pipe' });
  assert.equal(generated.status, 0, 'Generate the synthetic clip using FFmpeg');
  const env = { STRIPE_CONNECT_SECRET_KEY: 'sk_test_localfixture', RESEND_API_KEY: 'fixture',
    CLOUDFLARE_OAUTH_CLIENT_ID: 'reporting-client', CLOUDFLARE_OAUTH_CLIENT_SECRET: 'reporting-secret',
    STREAM_RECOVERY_FROM: 'workspace@example.test', STREAM_TURNSTILE_SITE_KEY: 'fixture', STREAM_TURNSTILE_SECRET_KEY: 'fixture' };
  const artwork = thumbnailBucket();
  const movies = filmUploadBucket();
  setup = await createSetup({ thumbnailFetch: artwork.fetcher, uploadFetch: async request => {
    const params = new URL(request.url).searchParams;
    if (params.get('list-type') !== '2') return movies.fetcher(request);
    const hasMore = !params.has('continuation-token');
    const files = hasMore ? ['Incorrect/Short film.mp4', 'art/poster.jpg', extensionlessKey] : [savedKey];
    return new Response('<ListBucketResult><IsTruncated>' + hasMore + '</IsTruncated>' +
      files.map(key => '<Contents><Key>' + encodeURIComponent(key) + '</Key><Size>100000</Size></Contents>').join('') +
      (hasMore ? '<NextContinuationToken>next-page</NextContinuationToken>' : '') + '</ListBucketResult>');
  },
    directory: path.join(temporary, 'state'), stripe, env,
    async reportFetch(url, options) {
      const path = new URL(url).pathname;
      if (path === '/oauth2/token') return Response.json({
        access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'Bearer'
      });
      if (path === '/oauth2/revoke') return new Response(null);
      if (path.endsWith('/payment-methods') && options.headers.Authorization === 'Bearer sample-billing')
        return Response.json({ success: true, result: [{ default: true }] });
      if (path.endsWith('/billable-usage') && options.headers.Authorization === 'Bearer sample-billing')
        return Response.json({ success: true, result: [
          { ServiceName: 'R2 Storage', ConsumedQuantity: 8.2, ConsumedUnit: 'GB-month' },
          { ServiceName: 'R2 Class A', ConsumedQuantity: 820000, ConsumedUnit: 'requests' },
          { ServiceName: 'R2 Class B', ConsumedQuantity: 320000, ConsumedUnit: 'requests' }
        ].map(item => ({ ...item, BillingCurrency: 'USD', BilledCost: 0 })) });
      if (path.endsWith('/r2/metrics')) return Response.json({
        success: true, result: { standard: { published: { payloadSize: 12e9 } } }
      });
      return new Response(null, { status: 403 });
    },
    verifyChallenge: async (_req, _env, token, {action}) => token === 'fixture-' + action ? {ok:true} : {ok:false,status:400},
    mailFetch: async (_url, req) => { emails.push(JSON.parse(req.body)); return new Response('{}'); },
    async resolveBucket({ bucketUrl: location, privateConfirmed, tokenValue, accessKeyId, secretAccessKey, uploadConsent, storageAccess }) {
      assert.equal(location, bucketUrl);
      assert.equal(privateConfirmed, 'yes');
      assert.equal(uploadConsent, 'yes');
      assert.equal(storageAccess, 'uploads');
      const config = { accountId, bucket, jurisdiction: 'default' };
      if (tokenValue) {
        guidedTokenAttempts++;
        return { ...config, accessKeyId: access, secretAccessKey: tokenValue === readToken ? secret : 'rejected-fixture-secret' };
      }
      guidedKeyAttempts++;
      return { ...config, accessKeyId, secretAccessKey };
    },
    async checkBucket(settings) {
      assert.equal(settings.bucket, bucket);
      assert.equal(settings.accountId, accountId);
      if (![access, replacementId].includes(settings.accessKeyId) || settings.secretAccessKey !== secret) throw Error('Test credential rejected');
    },
    sourceFor(settings) {
      if (movies.objects.has(settings.objectKey)) return createR2Source(settings, movies.fetcher);
      if (![savedKey, extensionlessKey].includes(settings.objectKey)) throw Error('Unknown test object');
      return createFileSource(fixture);
    }
  });
  const catalog = createPublicFilms({ store: setup.store, env, thumbnails: createThumbnails(setup.store, artwork.fetcher), authority: createRentalAuthority(randomBytes(32)) });
  viewer = await makeServer(null, { catalog });
  await new Promise(resolve => viewer.listen(0, '127.0.0.1', resolve));
  env.STREAM_VIEWER_ORIGIN = 'http://127.0.0.1:' + viewer.address().port;
  const app = await makeServer(() => { throw Error('Setup fixture is private'); }, { setup, demoEnv: {} });
  server = createServer((req, res) => {
    if (req.url === '/fixture/embed-host' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><title>Two screenings</title>' + publishedEmbeds);
    }
    if (req.url === '/fixture/provider' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><a href="/setup/stripe/return">Return to Stream</a>');
    }
    app.emit('request', req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium' });
  await checkSubtitleKeyboard(browser);
  report.chromium = browser.version();
  for (const [mode, storage] of [['new', 'new'], ['existing', 'existing'], ['new', 'existing'], ['existing', 'new'], ['reuse', 'existing']]) {
    const first = !report.scenarios.length;
    const owner = 'qa-' + mode + '-' + storage;
    stripe.existingOAuth = mode !== 'reuse';
    const context = await browser.newContext({ viewport: first ? { width: 390, height: 844 } : { width: 1240, height: 850 } });
    try {
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        // Playwright routes the first request of a redirect chain only.
        // Capture the 303 at Stream so the browser never contacts Cloudflare.
        if (url.origin === origin && url.pathname === '/setup/r2/billing' &&
            new URLSearchParams(route.request().postData()).get('action') === 'connect') {
          const response = await route.fetch({ maxRedirects: 0 });
          assert.equal(response.status(), 303);
          const consent = new URL(response.headers().location);
          assert.equal(consent.origin + consent.pathname, 'https://dash.cloudflare.com/oauth2/auth');
          const callback = new URL(consent.searchParams.get('redirect_uri'));
          callback.searchParams.set('state', consent.searchParams.get('state'));
          callback.searchParams.set('code', 'fixture-code');
          return route.fulfill({ contentType: 'text/html', body: '<a href="' + callback.href + '">Approve access</a>' });
        }
        if (url.href === 'https://challenges.cloudflare.com/turnstile/v0/api.js') {
          return route.fulfill({contentType:'text/javascript', body:`{ const widget = document.querySelector('.cf-turnstile');
            const field = document.createElement('input'); field.type='hidden'; field.name='cf-turnstile-response';
            field.value='fixture-' + widget.dataset.action; widget.append(field); }`});
        }
        if (url.origin === origin || url.origin === env.STREAM_VIEWER_ORIGIN) return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', e => trace.push({ problem: e.message }));
      page.on('response', response => {
        if (response.request().isNavigationRequest()) {
          const url = new URL(response.url());
          trace.push({ page: url.origin === origin ? url.pathname : url.hostname, status: response.status() });
        }
      });
      page.on('console', event => { if (event.type() === 'error' && event.text().includes('Content Security Policy')) trace.push({ problem: 'Page reported a Content Security Policy error' }); });
      page.setDefaultTimeout(8000);
      if (report.scenarios.length === 1) await checkDemoPosition(page, origin);
      if (first) {
        await checkSignup(page, origin);
        await checkAppearance(page, origin);
        await page.goto(origin + '/setup/sign-in');
        await page.locator('header').getByRole('link', { name: 'FAQ', exact: true }).click();
        await page.getByRole('heading', { name: 'What does it cost?' }).waitFor();
        await page.locator('#countries + #embed + #payouts:has(+ #costs)').getByRole('heading', {name:'Who owns my film and how do I get paid?'}).waitFor();
        await checkSiteFrame(page, null, true);
        await page.getByRole('button', { name: 'Dark mode', pressed: true }).waitFor();
        assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.faq-intro').offsetWidth - document.querySelector('main').clientWidth) <= 1));
        const footer = page.getByRole('contentinfo');
        assert.ok(await footer.getByRole('link', {name:'Stream home'}).isVisible());
        assert.ok(await footer.getByText(/DUST WAVE/).isVisible());
        await footer.locator('img').evaluate(image => image.decode());
        assert.ok(await page.getByRole('link', { name: 'Cloudflare R2 pricing' }).isVisible());
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await signIn(page, origin, owner);
      await page.locator('#storage[role=tabpanel]').waitFor();
      assert.equal(await page.locator('#payments').isVisible(), false);
      assert.deepEqual(await page.locator('.subtabs [role=tab]').allTextContents(), ['Storage', 'Payments', 'Coupons']);
      if (first) await page.getByRole('button', { name: 'Dark mode', pressed: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (evidence && (first || mode === 'reuse')) {
        await page.screenshot({ path: path.join(evidence, first ? 'setup-mobile.png' : 'setup-desktop.png'), fullPage: true });
      }
      if (first) {
        for (const topic of ['payments', 'storage']) {
          await openSection(page, topic);
          await page.locator('#' + topic + ' a[href="/setup/faq#' + topic + '"]').click();
          assert.equal(new URL(page.url()).hash, '#' + topic);
          await page.locator('section:target h2').waitFor({state:'visible'});
          assert.ok(await page.getByRole('button',{name:'Sign out'}).isVisible());
          await page.goBack();
        }
        await page.goto(origin + '/setup#payments');
        await page.locator('#payments[role=tabpanel]').waitFor();
        assert.equal(new URL(page.url()).pathname, '/setup/settings');
        assert.deepEqual(await page.locator('.workspace-nav .tab-bar a').allTextContents(), ['Dashboard', 'Settings']);
        report.pricing = { publicFaq: true, settingsDeepLinks: true, oldSetupLink: true };
        await checkSettingsFocus(page);
      }
      if (mode === 'reuse') delete env.CLOUDFLARE_OAUTH_CLIENT_ID;
      if (storage === 'existing') await connectBucket(page, mode === 'reuse' ? 'selected keys' : 'manual', mode === 'existing');
      if (mode === 'reuse') {
        const panel = page.locator('#storage .billing-report');
        const template = new URL(await panel.getByRole('link', { name: 'Create a reporting token in Cloudflare' }).getAttribute('href'));
        assert.equal(template.host, 'dash.cloudflare.com');
        assert.deepEqual(JSON.parse(template.searchParams.get('permissionGroupKeys')), [
          { key: 'billing', type: 'read' }, { key: 'account_analytics', type: 'read' }
        ]);
        await panel.getByLabel('Reporting token').fill('unverified-token');
        await panel.getByRole('button', { name: 'Verify and connect' }).click();
        await panel.getByText(/couldn't verify billing access/).waitFor();
        assert.equal(await panel.getByLabel('Reporting token').inputValue(), '');
        await panel.getByLabel('Reporting token').fill('sample-billing');
        await panel.getByRole('button', { name: 'Verify and connect' }).click();
        await panel.getByText(/Primary payment method on file/).waitFor();
        await panel.getByRole('button', { name: 'Disconnect reporting' }).click();
        await panel.getByRole('link', { name: 'Set up reporting' }).waitFor();
        env.CLOUDFLARE_OAUTH_CLIENT_ID = 'reporting-client';
        report.cloudflareTokenGuide = true;
      }
      const previewWithoutPayments = mode === 'new' && storage === 'existing';
      if (!previewWithoutPayments) await finishStripe(page, mode, first);
      if (storage === 'new') await connectBucket(page, 'token', first);
      if (first) {
        const panel = page.locator('#storage .billing-report');
        assert.equal(await panel.locator('input[type=password]').count(), 0);
        await panel.getByRole('button', { name: 'Connect with Cloudflare' }).click();
        await page.getByRole('link', { name: 'Approve access' }).click();
        await panel.getByText('12 GB', { exact: true }).waitFor();
        await panel.getByLabel('Reporting token').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await panel.getByRole('link', { name: 'Skip for now' }).click();
        await panel.getByRole('button', { name: 'Check usage' }).click();
        await panel.getByRole('link', { name: 'Add billing details' }).click();
        await page.waitForLoadState('domcontentloaded');
        await panel.getByLabel('Reporting token').fill('sample-billing');
        await panel.getByRole('button', { name: 'Verify and connect' }).click();
        await panel.getByText(/Primary payment method on file/).waitFor();
        assert.ok(!(await page.content()).includes('sample-billing'));
        await panel.getByRole('button', { name: 'Refresh report' }).click();
        await panel.getByRole('progressbar', { name: 'Storage this period' }).waitFor();
        assert.equal(await panel.getByRole('progressbar').count(), 3);
        assert.equal(await panel.getByText(/Approaching allowance/).count(), 1);
        const originalSize = page.viewportSize();
        for (const width of [1280, 390, 320]) {
          await page.setViewportSize({ ...originalSize, width });
          const usage = await panel.locator('.account-usage').boundingBox();
          const costs = await panel.locator('.monthly-costs').boundingBox();
          assert.ok(width === 1280 ? costs.x >= usage.x + usage.width : costs.y >= usage.y + usage.height);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await page.setViewportSize(originalSize);
        await panel.getByRole('link', { name: 'Replace reporting token' }).click();
        await panel.getByLabel('Reporting token').waitFor();
        await panel.getByRole('link', { name: 'Cancel' }).click();
        await panel.getByRole('button', { name: 'Disconnect reporting' }).click();
        await panel.getByRole('button', { name: 'Connect with Cloudflare' }).waitFor();
        report.cloudflareReporting = true;
        await replaceBucketKey(page, owner);
      }
      const privatePath = await registerFilm(page, first, origin, owner);
      if (previewWithoutPayments) {
        await openSection(page, 'payments');
        assert.equal(await page.locator('#payments .provider-status').textContent(), 'Not connected');
        await finishStripe(page, mode, false);
      }
      await openWorkspace(page, 'Dashboard');
      const filmRow = page.locator('details.dashboard-film');
      if (!await filmRow.evaluate(el => el.open)) await filmRow.locator('summary').first().click();
      if (first) {
        const template = filmRow.getByLabel('Poster template', { exact: true });
        const title = filmRow.getByLabel('Film title', { exact: true });
        const original = await title.inputValue();
        const saveDetails = filmRow.getByRole('button', {name:'Save film details'});
        assert.ok(await saveDetails.isDisabled());
        await title.fill('');
        await filmRow.getByRole('button', {name:'Publish film', exact:true}).click();
        assert.ok(await title.evaluate(field => field === document.activeElement && field.validity.valueMissing));
        await title.fill(original);
        assert.ok(await saveDetails.isDisabled());
        await title.selectText();
        await title.press('ArrowRight');
        await title.press('Backspace');
        assert.equal(await title.inputValue(), original.slice(0, -1));
        assert.ok(await saveDetails.isEnabled());
        await title.pressSequentially(original.at(-1));
        assert.equal(await title.inputValue(), original);
        assert.ok(await saveDetails.isDisabled());
        await title.press('Backspace');
        await title.press('ControlOrMeta+z');
        assert.equal(await title.inputValue(), original);
        assert.ok(await saveDetails.isDisabled());
        assert.equal(await template.inputValue(), 'marquee');
        await template.selectOption('broadside');
        assert.ok(await saveDetails.isEnabled());
        await title.fill('Temporary title');
        await template.selectOption('marquee');
        assert.ok(await saveDetails.isEnabled(), 'Another detail is still edited');
        await title.fill(original);
        assert.ok(await saveDetails.isDisabled());
        const renamed = 'Projection test & new title';
        await title.fill(renamed);
        await filmRow.frameLocator('.poster-preview').locator('#film-title').filter({ hasText: renamed }).waitFor();
        assert.equal(await filmRow.locator('summary .film-title').textContent(), original);
        await template.selectOption('marquee');
        // Wait for the saved dashboard title before testing persistence across a reload.
        await saveDetails.click();
        await filmRow.locator('summary .film-title').filter({hasText:renamed}).waitFor();
        await page.waitForLoadState('load');
        await page.reload();
        assert.equal(await title.inputValue(), renamed);
        assert.equal(await filmRow.locator('summary .film-title').textContent(), renamed);
        await title.fill(original);
        assert.equal(await template.inputValue(), 'marquee');
        await template.selectOption('broadside');
        await saveDetails.click();
        await filmRow.locator('summary .film-title').filter({hasText:original}).waitFor();
        await uploadSdh(page);
        assert.ok(await filmRow.getByText('Subtitles saved.', {exact:true}).isVisible());
        await openSection(page,'coupons');
        const create = page.getByRole('form', { name: 'New coupon' });
        await create.getByLabel('Code',{exact:true}).fill('FEST100');
        await create.getByLabel('Discount value').fill('100');
        await create.getByRole('combobox',{name:/^Title/}).selectOption(privatePath.split('/').pop());
        await create.getByRole('button',{name:'Add coupon'}).click();
        const saved = page.getByRole('form', { name: 'FEST100' });
        await saved.getByText('0 used or reserved', { exact: true }).waitFor();
        await page.waitForLoadState('domcontentloaded');
        assert.equal(await saved.getByRole('progressbar').count(), 0);
        assert.ok(await saved.getByRole('button',{name:'Save changes'}).isDisabled());
        await saved.getByLabel('Maximum uses',{exact:false}).fill('3');
        await saved.getByRole('button',{name:'Save changes'}).click();
        assert.equal(await saved.getByLabel('Maximum uses',{exact:false}).inputValue(),'3');
        const meter = saved.getByRole('progressbar', { name: 'Uses for FEST100' });
        assert.equal(await meter.getAttribute('aria-valuetext'), '0 of 3 used or reserved');
        const couponSize = page.viewportSize();
        for (const width of [1280, 390, 320]) {
          await page.setViewportSize({ ...couponSize, width });
          const discount = await saved.locator('.coupon-fields').boundingBox();
          const limits = await saved.getByRole('group', { name: 'Optional limits' }).boundingBox();
          assert.ok(width === 1280 ? limits.x >= discount.x + discount.width : limits.y >= discount.y + discount.height);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await page.setViewportSize(couponSize);
        await saved.getByRole('button',{name:'Remove coupon'}).click();
        await page.waitForURL('**/setup/settings?section=coupons#coupons');
        await saved.waitFor({state:'detached'});
        await openWorkspace(page,'Dashboard');
        if (!await filmRow.evaluate(el=>el.open)) await filmRow.locator('summary').first().click();
      }
      await page.getByRole('link', { name: 'Watch private preview' }).click();
      await page.waitForFunction(() => document.querySelector('video')?.duration === 10);
      if (first) {
        await page.locator('video').evaluate(video=>{video.textTracks[0].mode='showing';});
        await page.waitForFunction(()=>document.querySelector('video').textTracks[0]?.cues?.[0]?.text === '[Footsteps]');
        assert.equal(await page.locator('video').evaluate(video=>video.textTracks[0].cues[0].endTime),10);
      }
      await page.getByRole('link', { name: 'Back to film' }).click();
      assert.equal(await page.getByRole('link', { name: 'Watch private preview' }).getAttribute('href'), privatePath);
      await page.getByRole('button', { name: 'Add a film' }).click();
      await page.getByRole('heading', { name: 'Add a film' }).waitFor();
      assert.equal(await page.locator('#film [name="rightsAccepted"]').isChecked(), false);
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.goto(origin + privatePath);
      assert.equal(await page.locator('video').count(), 0);
      await signIn(page, origin, owner);
      assert.equal(await page.getByRole('tab', { name: 'Film', exact: true }).count(), 0);
      if (mode === 'existing' && storage === 'existing') {
        await resetAndReconnect(page, owner, 'qa-new-new', privatePath);
      }
      if (first) {
        await openWorkspace(page, 'Dashboard');
        await page.getByRole('button', { name: 'Dark mode', pressed: true }).waitFor();
        assert.equal(await page.getByRole('tab').count(), 0);
        for (const width of [390, 1024]) {
          await page.setViewportSize({ width, height: 844 });
          const overview = await page.getByRole('heading', { name: 'Overview' }).boundingBox();
          const films = await page.getByRole('heading', { name: 'Films' }).boundingBox();
          assert.ok(overview && films && overview.y < films.y);
        }
        await checkOverviewHelp(page);
        await checkTouchHelp(page);
        await checkFieldHelp(page.locator('#films'));
        assert.equal(await page.locator('.dashboard-film[open]').count(), 0);
        const mainWidth = await page.locator('main').boundingBox();
        assert.ok(mainWidth.width > 920, 'Use the desktop width for the dashboard');
        const summary = page.locator('.dashboard-film > summary');
        await summary.focus();
        await summary.press('Enter');
        const billing = page.locator('.credit-editor');
        const rows = billing.locator('.credit-row');
        const credits = rows.first().getByRole('textbox', { name: 'Name or credit', exact: true });
        await credits.fill('Directed by <Ada>');
        await summary.press('Space');
        assert.ok(await credits.isHidden());
        await summary.press('Enter');
        assert.equal(await credits.inputValue(), 'Directed by <Ada>');
        await page.getByRole('textbox', { name: 'Synopsis', exact: true }).fill('A short film.');
        const draftPoster = page.frameLocator('.poster-preview');
        await draftPoster.locator('.film-synopsis').getByText('A short film.').waitFor();
        await checkPosterWorkspace(page, page.locator('details.dashboard-film[open] .poster-workspace'));
        const draftMarkup = await draftPoster.locator('.details .film-info').innerHTML();
        const draftMasthead = await draftPoster.locator('.poster-head').innerHTML();
        await page.getByRole('button', { name: 'Save film details' }).click();
        await page.getByRole('button', { name: 'Publish film' }).click();
        const code = page.getByLabel('Embed code');
        await code.waitFor();
        const sharing = page.locator('.film-sharing');
        const frame = sharing.frameLocator('iframe');
        const publicUrl = env.STREAM_VIEWER_ORIGIN + '/embed/' + privatePath.split('/').pop();
        assert.deepEqual(new URL(await sharing.locator('iframe').getAttribute('src')).searchParams.get('show').split(','), ['synopsis','credits']);
        assert.equal(await frame.locator('.details .film-info').innerHTML(), draftMarkup);
        assert.equal(await frame.locator('.poster-head').innerHTML(), draftMasthead);
        await checkThumbnails(page, publicUrl, artwork);
        await sharing.getByRole('checkbox', {name:'Credits'}).uncheck();
        await sharing.getByRole('checkbox', {name:'Synopsis'}).uncheck();
        await frame.locator('.film-info').waitFor({state:'detached'});
        assert.equal(await sharing.locator('iframe').getAttribute('src'), publicUrl + '?poster=broadside');
        assert.equal(await frame.locator('.film-info').count(), 0);
        const blankField = sharing.getByRole('checkbox', { name: 'Filmmaker message' });
        await blankField.check();
        assert.equal(await sharing.locator('iframe').getAttribute('height'), '610');
        await blankField.uncheck();
        await page.setViewportSize({ width: 1024, height: 844 });
        const controlOffsets = () => sharing.evaluate(section => {
          const top = section.getBoundingClientRect().top;
          return ['h3', 'form', '.embed-code', '.copy-embed'].map(selector =>
            Math.round(section.querySelector(selector).getBoundingClientRect().top - top));
        });
        const stylePicker = sharing.getByLabel('Poster style');
        await stylePicker.selectOption('broadside');
        await frame.locator('body[data-poster=broadside] .poster-head #film-title').waitFor();
        const defaultOffsets = await controlOffsets();
        await sharing.getByRole('checkbox', { name: 'Credits' }).check();
        assert.equal(await sharing.locator('iframe').getAttribute('height'), '658');
        assert.deepEqual(await controlOffsets(), defaultOffsets, 'Growing the preview must preserve control spacing');
        await frame.getByText('Directed by <Ada>', { exact: true }).waitFor();
        assert.equal(await frame.getByText('A short film.').count(), 0);
        const embedUrl = await sharing.locator('iframe').getAttribute('src');
        const creditsCode = await code.inputValue();
        assert.equal(embedUrl, publicUrl + '?poster=broadside&show=credits');
        assert.equal(await sharing.locator('.public-player').getAttribute('href'), embedUrl);
        for (const scope of [sharing, frame]) {
          const open = scope.locator('[data-share-open]');
          await open.click();
          const dialog = scope.locator('.dw-share-sheet');
          const post = new URL(await dialog.locator('[data-network=x]').getAttribute('href'));
          assert.equal(post.searchParams.get('url'), embedUrl);
          await dialog.locator('[data-instagram]').click();
          const artwork = dialog.locator('.dw-share-art');
          for (const format of ['Story 9:16', 'Post 4:5']) {
            const option = artwork.getByRole('button', { name: format });
            await option.click();
            assert.equal(await option.getAttribute('aria-pressed'), 'true');
            assert.ok(await option.evaluate(button => {
              const style = getComputedStyle(button);
              return style.color !== style.backgroundColor;
            }), 'Selected image format must remain readable');
          }
          await artwork.getByRole('button', { name: 'Close' }).click();
          await artwork.waitFor({ state: 'detached' });
          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          assert.equal(await dialog.isVisible(), false);
        }
        assert.ok(creditsCode.includes(embedUrl.replace('&', '&amp;')));
        assert.ok(!(await code.inputValue()).includes(savedKey));
        await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }) && true);
        await sharing.getByRole('button', { name: 'Copy player link' }).click();
        await sharing.getByText('Copy the selected player link.').waitFor();
        assert.ok(await sharing.locator('.player-link').evaluate(field =>
          document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length));
        await page.evaluate(() => delete navigator.clipboard);
        assert.equal(await sharing.locator('.player-link').inputValue(), embedUrl);
        assert.equal(await code.inputValue(), creditsCode);
        await page.getByRole('button', { name: 'Copy embed code' }).click();
        await page.locator('.copy-status').filter({ hasText: /Embed code copied|selected embed code/ }).waitFor();
        assert.ok(await sharing.locator('.player-link').isHidden());
        await page.getByRole('textbox', { name: 'A film by', exact: true }).fill('Ada & Jo');
        await credits.fill('Bea');
        await rows.first().getByLabel('Role').fill('Camera and sound by');
        await billing.getByRole('button', {name:'Add credit'}).click();
        await rows.last().getByLabel('Role').fill('Desert field recordings');
        await rows.last().getByLabel('Name or credit').fill('Mesa & Co.');
        await rows.last().getByRole('button', {name:'Move credit up'}).click();
        assert.equal(await credits.inputValue(), 'Mesa & Co.');
        await billing.getByRole('button', {name:'Add credit'}).click();
        await rows.last().getByRole('button', {name:'Remove'}).click();
        assert.equal(await rows.count(), 2);
        await page.getByRole('button', { name: 'Save film details' }).click();
        await frame.getByText('Mesa & Co.', {exact:true}).waitFor();
        assert.deepEqual(await frame.locator('.credit-role').allTextContents(), ['Desert field recordings','Camera and sound by']);
        assert.deepEqual(await rows.locator('input[name=creditName]').evaluateAll(inputs => inputs.map(i => i.value)), ['Mesa & Co.','Bea']);
        await rows.first().getByRole('button', {name:'Move credit down'}).click();
        assert.ok(await filmRow.getByRole('button', {name:'Save film details'}).isEnabled());
        await rows.last().getByRole('button', {name:'Move credit up'}).click();
        assert.ok(await filmRow.getByRole('button', {name:'Save film details'}).isDisabled());
        assert.equal(await sharing.locator('iframe').getAttribute('src'), embedUrl);
        await sharing.getByRole('checkbox', {name:'A film by'}).check();
        await frame.getByText('A film by Ada & Jo', {exact:true}).waitFor();
        await sharing.getByRole('checkbox', {name:'A film by'}).uncheck();
        await stylePicker.selectOption('marquee');
        await frame.locator('body[data-poster=marquee] .details #film-title').waitFor();
        await checkBillingWidth(frame);
        if (evidence) await sharing.screenshot({ path: path.join(evidence, 'film-embed-builder.png') });
        await sharing.getByRole('checkbox', { name: 'Credits' }).uncheck();
        await frame.locator('.film-credits').waitFor({state:'detached'});
        assert.equal(await sharing.locator('iframe').getAttribute('src'), publicUrl + '?poster=marquee');
        const host = await context.newPage();
        try {
          publishedEmbeds = creditsCode + (await code.inputValue());
          await host.goto(origin + '/fixture/embed-host');
          const copies = host.locator('iframe');
          assert.ok((await copies.first().boundingBox()).height >= 478, 'Copied code has a usable poster height');
          assert.equal(await copies.first().contentFrame().locator('body').getAttribute('data-poster'), 'broadside');
          assert.equal(await copies.last().contentFrame().locator('body').getAttribute('data-poster'), 'marquee');
          await copies.nth(0).contentFrame().getByText('Mesa & Co.', { exact: true }).waitFor();
          await copies.nth(1).contentFrame().getByRole('heading', { name: 'Projection test <first cut>' }).waitFor();
          assert.equal(await copies.nth(1).contentFrame().locator('.film-info').count(), 0);
        } finally { await host.close(); }
        await checkTabPosition(page, page.locator('.film-navigation'), 'Price', 1280);
        const editor = page.getByRole('form', { name: 'Edit prices and playback for Projection test <first cut>' });
        for (const [width, columns] of [[320, 2], [390, 2], [1024, 4]]) {
          await page.setViewportSize({ width, height: 844 });
          const inputs = await editor.locator('input[type=number]').all();
          const bounds = await Promise.all(inputs.map(input => input.boundingBox()));
          assert.equal(bounds.length, 4);
          assert.ok(bounds.every(box => box && box.width <= 160 && box.height >= 44));
          assert.equal(new Set(bounds.map(box => box.y)).size, 4 / columns);
          assert.equal(bounds[0].y, bounds[1].y, 'Keep rental price and duration together');
          const fieldset = await editor.getByRole('group').boundingBox();
          const save = await editor.getByRole('button', { name: 'Save prices' }).boundingBox();
          assert.equal(await page.getByRole('link', { name: 'Open public player' }).count(), 0);
          assert.ok(save.y - (fieldset.y + fieldset.height) >= 12);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await page.getByLabel('Free preview (seconds)').fill('0');
        await editor.getByLabel('Rental price (USD)').fill('2.00');
        await page.getByLabel('Rental duration (hours)').fill('12');
        const filmId = privatePath.split('/').pop();
        const savedDashboard = origin + '/setup/dashboard?film=' + filmId + '&tab=price#' + filmId;
        // The form redirects back to the current URL. Wait for the new document
        // before reloading, otherwise the reload can race the save.
        await Promise.all([
          page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url() === savedDashboard),
          editor.getByRole('button', { name: 'Save prices' }).click()
        ]);
        await page.waitForLoadState('load');
        await page.reload();
        assert.equal(await editor.getByLabel('Free preview (seconds)').inputValue(), '0');
        assert.equal(await editor.getByLabel('Rental duration (hours)').inputValue(), '12');
        await checkRevenueChart(context, origin, setup.store, catalog.get(filmId));
        await page.locator('.film-navigation').getByRole('link', { name: 'Details', exact: true }).click();
        await page.getByRole('button', { name: 'Unpublish film' }).click();
        await page.getByRole('button', { name: 'Publish film' }).waitFor();
        assert.equal(await page.getByLabel('Embed code').count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await checkArchive(page, filmId, 'film');
        report.filmmakerDashboard = 'create film, private preview, publish, copy independent embed selections, update saved details, change prices, unpublish, archive, restore privately';
        await checkFilmUpload(page, movies);
        await checkProgramEditor(page);
      }
      if (mode === 'reuse') await checkLegacyBucketUpgrade(page, owner);
      report.scenarios.push({ stripe: mode, cloudflare: storage, savedPreviewSeconds: 10, resumed: true, previewWithoutPayments });
    } finally { await context.close(); }
  }
  assert.deepEqual(starts, ['new', 'resume', 'existing', 'new', 'new', 'existing', 'reuse']);
  assert.equal(outboundRequests, 0);
  assert.equal(guidedTokenAttempts, 5, 'Two guided connections, one legacy upgrade, two unsuccessful attempts');
  assert.equal(guidedKeyAttempts, 2);
  assert.equal(artwork.probes.size, 7, 'Every accepted setup or upgrade credential passed a write-and-delete check');
  for (const key of artwork.probes) assert.ok(!artwork.objects.has(key));
  report.cloudflareSetup = { guidedTokenConnections: 2, selectedBucketWithKeyPair: 1, manualConnections: 2, handledWrongTokenAndKey: true };
  report.passed = true;
} catch (error) {
  report.at = error.stack?.match(/check-setup-browser\.js:\d+:\d+/)?.[0];
  report.passed = false;
  report.lastNavigations = trace.slice(-5);
  report.error = String(error.message).replace(/https?:\/\/[^\s]+/g, '[URL]').replace(/[\w.-]{28,}/g, '[redacted]').slice(0, 400);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (viewer?.listening) await new Promise(resolve => viewer.close(resolve));
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  setup?.close();
  await rm(temporary, { recursive: true, force: true });
  if (evidence) await writeFile(path.join(evidence, 'setup-browser.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report, null, 2));
}
