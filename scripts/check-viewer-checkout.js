// Real cross-site player, encrypted HLS and POST attachment; local provider doubles only.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pictureSubtitles } from '../test/fixtures/picture-subtitles.js';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { readSrt } from '../src/film-subtitles.js';
import { openFilm } from '../src/media.js';
import { createRentalAuthority, rentalScope } from '../src/rental.js';
import { embedLayout, escapeHtml, iframeCode } from '../src/film-embed.js';
import { makeServer } from '../src/server.js';
import { checkProgramLayout, checkProgramPlayer, programFixture } from './program-player-rehearsal.js';
import { createFileSource } from '../src/source.js';

const clock = fileURLToPath(new URL('../.local/clock.mp4', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'stream-subtitled-checkout-'));
const path = join(directory, 'screening.mkv');
const text = join(directory, 'words.srt'), picture = join(directory, 'picture.sup');
await Promise.all([
  writeFile(text, '1\n00:00:00,000 --> 00:00:11,000\nPreview caption\n\n2\n00:02:00,000 --> 00:02:10,000\nPaid caption\n'),
  writeFile(picture, pictureSubtitles())
]);
execFileSync('ffmpeg', ['-v', 'error', '-i', clock, '-i', text, '-itsoffset', '2', '-f', 'sup', '-i', picture,
  '-map', '0:v:0', '-map', '0:a:0', '-map', '1:s', '-map', '2:s', '-c', 'copy',
  '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=fra', path]);
const uploadedTrack = {id:'u-11111111-1111-4111-8111-111111111111',language:'en',label:'English SDH',kind:'captions',format:'text'};
const uploadedText = readSrt(Buffer.from('1\n00:00:01,000 --> 00:00:11,000\n[Street sounds]\n\n2\n00:01:00,000 --> 00:01:01,000\n[Door closes]'),130);
const source = {...createFileSource(path),uploadedSubtitles:{list:()=>[uploadedTrack],read:id=>id===uploadedTrack.id ? uploadedText : null}};
const film = await openFilm(source);
const fileHead = await source.head();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedHash = hash(await readFile(path));
const offers = new Map(['first', 'second', 'legacy'].map(id => [id, { id, title: 'Test film ' + id, scope: 'test/' + id,
  prices: { rent: 99, buy: 299 }, revision: film.revision, authority: createRentalAuthority(randomBytes(32)) }]));
const program = await programFixture({ clock, directory, text, picture, path, duration:film.duration });
offers.set(program.offer.id, program.offer);
const poster = await sharp({create:{width:160,height:90,channels:3,background:'#777'}}).jpeg().toBuffer();
const views = [];
const catalog = {
  recordView(id, kind, eventId, {memberId, seconds}) { views.push({id, kind, eventId, memberId, seconds}); },
  poster: () => poster,
  get: (id, options) => id === program.offer.id && program.withdrawn && !options?.entitled ? undefined : offers.get(id),
  verify: id => offers.get(id), list: () => [...offers.values()],
  open: (id, options) => id === program.offer.id ? program.open(options?.memberId) : openFilm(source),
  programFile: (_id, _revision, memberId) => program.file(memberId),
  async download(id) { return { title: offers.get(id).title, size: fileHead.size, extension: 'mkv', contentType: 'video/x-matroska', stream: (start, end, signal) => createReadStream(path, { start, end: end - 1, signal }) }; }
};
const orders = new Map();
const sessions = new Map();
let interruptNext = false;
let mismatchedTotal;
let opening;
let downloadChecks = 0;
const checkout = {
  async start({ offer, token, kind, tipPercent, viewingAddress, couponCode }) {
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(['rent', 'buy'].includes(kind));
    if (interruptNext) { interruptNext = false; throw Error('Simulated outage'); }
    if (opening) await opening.promise;
    if (!orders.has(token)) {
      if (couponCode && couponCode !== 'SCREENING') throw Object.assign(Error('That coupon is unavailable for this offer.'),{code:'coupon_invalid'});
      const filmAmount = couponCode ? 0 : offer.prices[kind], tipAmount = Math.round(filmAmount * tipPercent / 100);
      const taxPolicy = offer.id === 'second' || (offer.id === 'first' && kind === 'buy') ? 'marketplace-v1' : undefined;
      const order = { offer, kind, couponCode, id: 'session_' + (orders.size + 1), status: 'pending',
        filmAmount, tipPercent, tipAmount, taxPolicy, amount: filmAmount + tipAmount, attempts: 0, submissions: 0, pendingChecks: 0 };
      if (viewingAddress) {
        assert.deepEqual([viewingAddress.country,viewingAddress.state,viewingAddress.city,viewingAddress.postalCode], ['US','NM','Albuquerque','87102']);
        if (viewingAddress.line1 === '1 Civic Plaza NW') {
          assert.deepEqual([filmAmount,tipAmount],[99,10]);
          order.quote = { manualTax:true, chargedTotalCents:117, taxCents:9, tipTaxCents:1 };
        } else order.quote = { useViewingAddress:true };
      }
      orders.set(token, order);
      sessions.set(order.id, order);
    }
    const order = orders.get(token);
    assert.equal(order.offer, offer);
    assert.equal(order.kind, kind);
    assert.equal(order.tipPercent, tipPercent);
    return order.status === 'paid' ? { status: 'paid' } :
      { clientSecret: order.id, publishableKey: 'pk_test_fixture', account: order.taxPolicy ? null : 'acct_' + offer.id, taxPolicy: order.taxPolicy,
        ...(order.couponCode && {couponCode:order.couponCode,listAmount:offer.prices[kind]}),
        uiMode: offer.id === 'legacy' || order.amount === 0 ? 'embedded_page' : 'elements', orderId: order.id, amount: order.amount,
        filmAmount: order.filmAmount, tipPercent, tipAmount: order.tipAmount, currency: 'usd', title: offer.title, kind, ...order.quote };
  },
  async abandon({ offer, token }) {
    const order = orders.get(token);
    if (!order) return { status: 'pending' };
    assert.equal(order.offer, offer);
    if (!order.submissions && order.status === 'pending') order.status = 'expired';
    return { status: order.status };
  },
  async status({ offer, token }) {
    const order = orders.get(token);
    if (!order || order.offer !== offer) return { status: 'pending' };
    if (order.submissions && order.status === 'pending') order.pendingChecks++;
    const details = order.offer.type === 'program' ? {program: {title:offer.title, revision:offer.revision, lineup:offer.lineup}, memberId:order.memberId, position:order.position} : {};
    return { status: order.status, kind: order.kind, receipt: order.receipt, ...details };
  },
  position({ offer, token, memberId, seconds }) {
    const order = orders.get(token);
    if (order?.offer !== offer || order.status !== 'paid') return false;
    order.memberId = memberId;
    order.position = seconds;
    return true;
  },
  accessAllowed({ offer, orderId, kind }) {
    const order = sessions.get(orderId);
    return order?.offer === offer && order.kind === kind && order.status === 'paid';
  },
  verifyPlayback(request) { return checkout.accessAllowed(request); },
  async verifyPurchase({ offer, orderId }) {
    downloadChecks++;
    const order = sessions.get(orderId);
    return order?.offer === offer && order.kind === 'buy' && order.status === 'paid';
  }
};
async function confirm(id) {
  const order = sessions.get(id);
  assert.ok(order);
  const { scope, revision, authority } = order.offer;
  const amount = order.charged ?? order.amount;
  const entitlement = { film: scope, revision };
  if (amount === 0 && order.couponCode) {
    order.status = 'paid';
    order.receipt = await authority.issueCouponReceipt({status:'paid',couponId:'fixture',sessionId:id,orderId:id,
      amount,chargedTotalCents:0,kind:order.kind,scope,revision,paidAt:Math.floor(Date.now()/1000),rentalHours:48},entitlement);
    return;
  }
  const pi = 'pi_' + id;
  const intent = { object: 'payment_intent', id: pi, status: 'succeeded', livemode: false, amount, amount_received: amount, currency: 'usd',
    metadata: { product: 'stream-rental-prototype', scope: rentalScope(entitlement), amount: String(amount), kind: order.kind, order: id },
    latest_charge: { object: 'charge', status: 'succeeded', payment_intent: pi, livemode: false, captured: true, amount,
      amount_captured: amount, currency: 'usd', paid: true, refunded: false, amount_refunded: 0, disputed: false,
      created: Math.floor(Date.now() / 1000) } };
  order.receipt = order.kind === 'buy' ? await authority.issuePurchaseReceipt(intent, entitlement, { amount, orderId: id }) :
    await authority.issueReceipt(intent, entitlement, { amount, orderId:id });
  order.status = 'paid';
}

const recovery = { request(offer, email) {
  assert.equal(offer.id, 'first');
  assert.equal(email, 'viewer@example.test');
} };
const player = await makeServer(null, { catalog, checkout, recovery });
const downloadResponses = [];
player.on('request', (req, res) => {
  if (req.url.endsWith('/download')) res.on('close', () => downloadResponses.push({
    method: req.method, status: res.statusCode, originMatched: req.headers.origin === 'http://' + req.headers.host
  }));
});
await new Promise(resolve => player.listen(0, '127.0.0.1', resolve));
const app = 'http://127.0.0.1:' + player.address().port;
const publisher = createServer((req, res) => {
  const embed = program.offer.id + '?show=synopsis';
  if (req.url.startsWith('/builder/')) {
    const mode = req.url.split('/').pop();
    const offer = mode === 'program' ? program.offer : offers.get('second');
    const layout = embedLayout(app + '/embed/' + offer.id, [], [], offer === program.offer, 'marquee', offer.lineup?.length);
    const code = iframeCode(layout, offer.title);
    const permissions = 'allow-scripts allow-same-origin ' + (mode === 'blocked' ? 'allow-forms' : 'allow-popups allow-popups-to-escape-sandbox');
    const content = mode === 'restricted' ? code.replace('<iframe ', '<iframe sandbox="allow-scripts" ') :
      mode === 'stripped' ? code.replace(/ style="[^"]*"/, '') : mode === 'url' ?
      `<iframe src="${escapeHtml(layout.src)}" width="100%" height="600" frameborder="0"></iframe>` :
      `<iframe sandbox="${permissions}" srcdoc="${escapeHtml(code)}" style="width:100%;height:630px;border:0"></iframe>`;
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Builder</title>' + content);
    return;
  }
  const dimensions = req.url === '/program-layout' ? [[embed, 320, 640], [embed, 900, 640]] :
    [['first?poster=marquee', 320, 600], ['second?poster=broadside', 375, 680], ['first', 300, 150], ['legacy', 900, 660], [embed + '&poster=broadside', 480, 640]];
  const frames = dimensions.map(([id, width, height]) => `<iframe allow="autoplay; payment; picture-in-picture ${id === 'legacy' ? "'none'" : '*'}" width="${width}" height="${height}" src="${app}/embed/${id}"></iframe>`);
  res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Publisher</title>' +
    '<style>body{margin:0;display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px}iframe{border:0}</style>' + frames.join('\n'));
});
await new Promise(resolve => publisher.listen(0, '127.0.0.1', resolve));
const host = 'http://localhost:' + publisher.address().port;

// The player runs unchanged against a local double of Stripe's public client
// API. Synthetic card and contact fields live inside separate-origin frames.
const vendor = 'https://checkout.stripe.com';
const library = 'https://js.stripe.com/endive/stripe.js';
// This double never receives card or contact values. Each provider iframe
// sends only completeness, just as the merchant-facing Elements events do.
function stripeFixture(vendor) {
  window.Stripe = (key, { stripeAccount } = {}) => {
    const filmId = location.pathname.split('/')[2];
    if (key !== 'pk_test_fixture' || (stripeAccount && stripeAccount !== 'acct_' + filmId)) throw Error('Seller mismatch');
    return {
      initCheckoutElementsSdk({ clientSecret, elementsOptions, defaultValues }) {
        if (!elementsOptions?.appearance) throw Error('Checkout appearance missing');
        const complete = new Map();
        const change = new Set();
        let quote, added = 0, included = 0;
        const money = cents => ({ amount: new Intl.NumberFormat('en-US', { style: 'currency', currency: quote.currency }).format(cents / 100), minorUnitsAmount: cents });
        function session() {
          const ready = !quote.taxPolicy || quote.manualTax || complete.get('billing');
          return { currency: quote.currency, email: null, tax: { status: ready ? 'ready' : 'requires_billing_address' },
            total: { subtotal: money(quote.amount), taxExclusive: money(added), taxInclusive: money(included), total: money(quote.amount + added) },
            canConfirm: Boolean(ready && complete.get('contact') && complete.get('card')) };
        }
        function element(kind) {
          const frame = document.createElement('iframe');
          frame.title = 'Test ' + (kind === 'card' ? 'payment' : kind) + ' details';
          frame.src = vendor + '/' + kind;
          frame.style.cssText = 'border:0;display:block;width:100%;height:' + (kind === 'contact' ? 75 : 175) + 'px';
          const handlers = new Map();
          const notify = (name, event = {}) => handlers.get(name)?.forEach(callback => callback(event));
          function receive(e) {
            if (e.source !== frame.contentWindow || e.origin !== vendor || e.data.type !== 'complete') return;
            complete.set(kind, e.data.complete);
            if (kind === 'billing') {
              // Synthetic 8% jurisdiction, rounded independently on each line.
              added = e.data.taxed ? Math.round(quote.filmAmount * .08) : 0;
              included = e.data.taxed ? Math.round(quote.tipAmount * .08 / 1.08) : 0;
            }
            notify('change', { complete: e.data.complete });
            change.forEach(callback => callback(session()));
          }
          frame.addEventListener('load', () => notify('ready'));
          frame.addEventListener('error', () => notify('loaderror'));
          return {
            on(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); },
            mount(selector) { window.addEventListener('message', receive); (typeof selector === 'string' ? document.querySelector(selector) : selector).append(frame); },
            destroy() { window.removeEventListener('message', receive); frame.remove(); }
          };
        }
        return {
          changeAppearance(next) { if (next.variables.fontSizeBase !== '16px') throw Error('Unexpected field text size'); },
          on(event, callback) { if (event === 'change') change.add(callback); },
          off(event, callback) { if (event === 'change') change.delete(callback); },
          createContactDetailsElement: () => element('contact'),
          createBillingAddressElement(options) {
            if (!quote.taxPolicy || quote.manualTax || quote.useViewingAddress || options.autocomplete?.mode !== 'automatic') throw Error('Unexpected billing address configuration');
            return element('billing');
          },
          createShippingAddressElement() {
            if (!quote.useViewingAddress || defaultValues?.shippingAddress?.address?.postal_code !== '87102') throw Error('Missing viewing address');
            return element('billing');
          },
          createPaymentElement(options) {
            if (options.paymentMethodOrder?.[0] !== 'card') throw Error('Card should be the first available method');
            if (options.layout?.defaultCollapsed === true) throw Error('Card fields should be open');
            const fullBilling = quote.taxPolicy && !quote.manualTax && !quote.useViewingAddress;
            if (options.fields.billingDetails.address !== (fullBilling ? 'never' : 'if_required')) throw Error('Unexpected billing fields');
            return element('card');
          },
          async loadActions() {
            quote = await fixtureOrder(clientSecret, 'read');
            if (quote.manualTax) { added = quote.taxCents - quote.tipTaxCents; included = quote.tipTaxCents; }
            if (quote.taxPolicy ? stripeAccount !== undefined : stripeAccount !== 'acct_' + filmId) throw Error('Wrong Stripe account');
            return { type: 'success', actions: {
              getSession: session,
              async confirm(options) {
                if (options?.redirect !== 'if_required') throw Error('Unexpected payment redirect');
                if (!session().canConfirm) return { type: 'error', error: { message: 'Complete your payment details.' } };
                return fixtureOrder(clientSecret, 'submit', session().total.total.minorUnitsAmount);
              }
            } };
          }
        };
      },
      async createEmbeddedCheckoutPage({ fetchClientSecret, onComplete }) {
        const id = await fetchClientSecret();
        const frame = document.createElement('iframe');
        frame.src = vendor + '/legacy';
        frame.title = 'Legacy test card form';
        frame.addEventListener('load', () => frame.contentWindow.postMessage(id, vendor));
        const complete = e => { if (e.origin === vendor && e.source === frame.contentWindow && e.data === 'complete') onComplete(); };
        return { mount(selector) { window.addEventListener('message', complete); document.querySelector(selector).append(frame); },
          destroy() { window.removeEventListener('message', complete); frame.remove(); } };
      }
    };
  };
}

const mockStripe = '(' + stripeFixture.toString() + ')(' + JSON.stringify(vendor) + ');';
function providerForm(kind) {
  const fields = kind === 'contact' ?
    '<label>Email<input type="email" autocomplete="email" required></label>' :
    kind === 'billing' ? '<label>Street address<input autocomplete="address-line1" required></label>' +
    '<label>ZIP code<input id="zip" autocomplete="postal-code" pattern="[0-9]{5}" required></label>' :
    '<label>Card number<input autocomplete="cc-number" pattern="[0-9]{16}" required></label>' +
    '<label>Expiry<input autocomplete="cc-exp" pattern="[0-9]{2}/[0-9]{2}" required></label>' +
    '<label>Security code<input autocomplete="cc-csc" pattern="[0-9]{3}" required></label>';
  return '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">' +
    '<style>*{box-sizing:border-box}body{margin:0;font:16px sans-serif}label,input{display:block;width:100%}input{font:inherit;min-height:32px}</style>' +
    '<form>' + fields + '</form><script>document.addEventListener("input",()=>parent.postMessage({type:"complete",taxed:document.querySelector("#zip")?.value==="87102",complete:document.forms[0].checkValidity()},' +
    JSON.stringify(app) + '));</script></html>';
}
const legacyForm = `<button disabled>Submit legacy payment</button><script>
let id; const button = document.querySelector('button');
addEventListener('message', e => { if(e.origin === '${app}' && e.source === parent) { id = e.data; button.disabled = false; } });
button.onclick = async () => { await completeLegacy(id); parent.postMessage('complete', '${app}'); };
</script>`;

const requests = [];
async function install(context) {
  await context.exposeBinding('fixtureOrder', async ({ frame }, id, operation, charged) => {
    assert.equal(new URL(frame.url()).origin, app);
    const order = sessions.get(id);
    assert.equal(new URL(frame.url()).pathname, '/embed/' + order.offer.id);
    if (operation === 'read') {
      const quote = { amount: order.amount, filmAmount: order.filmAmount, tipAmount: order.tipAmount,
        taxPolicy: order.taxPolicy, currency: 'usd', ...order.quote, ...mismatchedTotal };
      mismatchedTotal = undefined;
      return quote;
    }
    assert.equal(operation, 'submit');
    order.attempts++;
    if (order.declineNext) {
      order.declineNext = false;
      return { type: 'error', error: { message: 'The test card was declined. Try another card.' } };
    }
    order.submissions++;
    order.charged = charged;
    return { type: 'success', session: { status: 'complete' } };
  });
  await context.exposeBinding('completeLegacy', ({ frame }, id) => {
    assert.equal(frame.url(), vendor + '/legacy');
    assert.ok(sessions.get(id).offer.id === 'legacy' || sessions.get(id).couponCode === 'SCREENING');
    return confirm(id);
  });
  await context.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push({ url: url.href, referrer: request.headers().referer || '', method: request.method() });
    if (url.origin === app) {
      const payload = request.url() + (request.postData() || '');
      assert.doesNotMatch(payload, /4242424242424242|5555555555554444|stream-viewer(?:@|%40)example[.]test|Mock(?: |\+|%20)Lane/);
    }
    if (url.origin === app || url.origin === host) return route.continue();
    if (url.href === library) return route.fulfill({ contentType: 'text/javascript', body: mockStripe });
    if (url.origin === vendor && ['/card', '/contact', '/billing'].includes(url.pathname)) return route.fulfill({ contentType: 'text/html', body: providerForm(url.pathname.slice(1)) });
    if (url.href === vendor + '/legacy') return route.fulfill({ contentType: 'text/html', body: legacyForm });
    return route.abort();
  });
}

async function preview(frame, captions = false, native = false) {
  await frame.waitForFunction(() => document.querySelector('#download')?.target.startsWith('stream-file-'));
  assert.equal(await frame.locator('#purchase').isHidden(), true);
  await frame.locator('video').evaluate(video => { video.muted = true; });
  const video = frame.locator('video');
  if (native) {
    assert.ok(await video.evaluate(v => v.controls && v.preload === 'none' && v.src.endsWith('/preview.mp4')));
    // Space invokes the browser's native Play action regardless of the platform's media-bar layout.
    await video.press('Space');
  } else {
    await frame.getByRole('button', { name: 'Play 10-second preview' }).click();
  }
  await video.scrollIntoViewIfNeeded();
  try {
    await frame.waitForFunction(() => document.querySelector('video').currentTime > .1, null, { polling: 100, timeout: 12000 });
  } catch (cause) {
    const state = await frame.locator('video').evaluate(video => ({
      width: innerWidth, title: document.title, status: document.querySelector('#status').textContent,
      ready: video.readyState, duration: video.duration, paused: video.paused, error: video.error?.code
    }));
    throw new Error('Preview did not start: ' + JSON.stringify(state), { cause });
  }
  if (captions) {
    const menu = frame.getByRole('combobox', { name: 'Subtitles' });
    await frame.locator('video').evaluate(video => video.pause());
    const tools = frame.locator('.video-tools');
    const [overlay, screen] = await Promise.all([tools.boundingBox(), frame.locator('video').boundingBox()]);
    assert.ok(overlay.x >= screen.x && overlay.y >= screen.y &&
      overlay.x + overlay.width <= screen.x + screen.width && overlay.y + overlay.height <= screen.y + screen.height);
    const pip = frame.getByRole('button', { name:'Picture-in-picture' });
    if (await frame.evaluate(() => document.pictureInPictureEnabled)) {
      await pip.click();
      await frame.waitForFunction(() => document.pictureInPictureElement === document.querySelector('video'));
      assert.equal(await pip.getAttribute('aria-pressed'), 'true');
      await pip.click();
      await frame.waitForFunction(() => !document.pictureInPictureElement);
    }
    await menu.selectOption({label:'English SDH'});
    await frame.waitForFunction(() => [...document.querySelector('video').textTracks].some(track =>
      track.mode === 'showing' && track.kind === 'captions' && track.cues?.length === 1 &&
      track.cues[0].text === '[Street sounds]' && track.cues[0].endTime === 10));
    // Exercise pointer selection without leaving an OS-owned picker over the playing video.
    await menu.focus();
    await menu.dispatchEvent('pointerdown', { pointerType: 'mouse' });
    await menu.selectOption('s2');
    await frame.waitForFunction(() => [...document.querySelector('video').textTracks]
      .some(track => track.mode === 'showing' && track.cues?.length === 1 && track.cues[0].endTime === 10));
    const captionOutline = () => menu.evaluate(select => getComputedStyle(select.closest('label')).outlineStyle);
    assert.equal(await captionOutline(), 'none');
    await frame.locator('video').evaluate(video => video.play());
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('.video-tools')).opacity === '0');
    assert.ok(await menu.evaluate(select => document.activeElement === select));
    await menu.press('Tab');
    await frame.page().keyboard.press('Shift+Tab');
    assert.equal(await captionOutline(), 'solid');
    await frame.waitForFunction(() => getComputedStyle(document.querySelector('.video-tools')).opacity === '1');
    await frame.locator('video').evaluate(video => { video.pause(); video.currentTime = 4; });
    await menu.selectOption('s3');
    await frame.waitForFunction(() => {
      const video = document.querySelector('video');
      return video.currentSrc.endsWith('?subtitle=s3') && video.readyState >= 2 && video.currentTime >= 4 && video.paused;
    });
    await menu.selectOption('');
    await frame.waitForFunction(() => {
      const video = document.querySelector('video');
      return video.currentSrc.endsWith('/preview.mp4') && video.readyState >= 2 && video.currentTime >= 4;
    });
    await menu.selectOption('s2');
    await frame.locator('video').evaluate(video => video.play());
  }
  if (frame.url().endsWith('/legacy')) assert.equal(await frame.locator('#picture-in-picture').isHidden(), true);
  const length = await frame.locator('video').evaluate(video => { video.currentTime = 9.7; return video.duration; });
  assert.ok(Math.abs(length - 10) < .1);
  await frame.locator('#rent').waitFor();
  assert.equal(await frame.locator('video').evaluate(video => video.ended), true);
}

async function waitFor(check, message) {
  const end = Date.now() + 15000;
  while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(check(), message);
}

async function checkoutFits(frame, [width, height]) {
  const element = await frame.frameElement();
  await element.evaluate((iframe, [w, h]) => { iframe.width = w; iframe.height = h; }, [width, height]);
  await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  const bounds = await frame.locator('#payment').evaluate(node => {
    const scroll = node.querySelector('#checkout-scroll');
    const button = node.querySelector('#confirm-payment');
    const top = button.getBoundingClientRect().top;
    scroll.scrollTop = scroll.scrollHeight;
    const action = button.getBoundingClientRect();
    const lastField = node.querySelector('#payment-element iframe').getBoundingClientRect();
    const selectors = ['#checkout-heading', '#close-checkout', '#confirm-payment', '#contact-element iframe', '#payment-element iframe'];
    if (!node.querySelector('#billing-location').hidden) selectors.push('#billing-address-element iframe');
    return {
      overflow: Math.max(document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight),
      hasNames: selectors.slice(0, 3).every(selector => node.querySelector(selector)?.innerText.trim()),
      visibleAction: action.top >= 0 && action.bottom <= innerHeight + 1 && action.height >= 44 &&
        document.elementFromPoint(action.x + action.width / 2, action.y + action.height / 2) === button,
      scrollsIndependently: Math.abs(action.top - top) <= 1 && lastField.bottom <= scroll.getBoundingClientRect().bottom + 1 &&
        scroll.getBoundingClientRect().bottom <= action.top + 1,
      fits: selectors.every(selector => {
        const box = node.querySelector(selector)?.getBoundingClientRect();
        return box && box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1;
      })
    };
  });
  assert.ok(bounds.overflow <= 1 && bounds.fits && bounds.visibleAction && bounds.scrollsIndependently && bounds.hasNames,
    width + '×' + height + ' checkout: ' + JSON.stringify(bounds));
}

async function fillCard(frame) {
  const contact = frame.frameLocator('iframe[title="Test contact details"]');
  const payment = frame.frameLocator('iframe[title="Test payment details"]');
  const email = contact.getByLabel('Email', { exact: true });
  const number = payment.getByLabel('Card number', { exact: true });
  await number.waitFor({ state: 'visible' });
  assert.equal(await email.getAttribute('autocomplete'), 'email');
  assert.equal(await number.getAttribute('autocomplete'), 'cc-number');
  assert.equal(await frame.locator('#card-form input[autocomplete^="cc-"]').count(), 0);
  await email.fill('stream-viewer@example.test');
  await number.fill('4242424242424242');
  await payment.getByLabel('Expiry').fill('12/34');
  await payment.getByLabel('Security code').fill('123');
  return { email, number };
}

async function payByCard(frame, order, { retry = false, sizes = [], newTab = false } = {}) {
  const amount = cents => '$' + (cents / 100).toFixed(2);
  const submit = frame.locator('#confirm-payment');
  await submit.waitFor();
  for (const size of sizes) await checkoutFits(frame, size);
  const { email, number } = await fillCard(frame);
  let expectedCharge = order.amount;
  if (order.taxPolicy) {
    await frame.getByText('Enter your billing address to calculate tax.').waitFor();
    assert.ok(await submit.isDisabled());
    await frame.locator('#card-form').evaluate(form => form.requestSubmit());
    assert.equal(order.attempts, 0, 'A missing tax location must block confirmation.');
    const location = frame.frameLocator('iframe[title="Test billing details"]');
    const street = location.getByLabel('Street address');
    const zip = location.getByLabel('ZIP code');
    assert.equal(await street.getAttribute('autocomplete'), 'address-line1');
    await street.fill('10 Mock Lane');
    await zip.fill('97201');
    await frame.getByText('Film tax $0.00', { exact: true }).waitFor();
    await frame.getByRole('button', { name: 'Pay ' + amount(order.amount), exact: true }).waitFor();
    await zip.fill('');
    await frame.getByText('Enter your billing address to calculate tax.').waitFor();
    assert.ok(await submit.isDisabled());
    await zip.fill('87102');
    const added = Math.round(order.filmAmount * .08);
    const included = Math.round(order.tipAmount * .08 / 1.08);
    expectedCharge += added;
    const taxLine = 'Film tax ' + amount(added) + (included > 0 ? ' · Tax included in tip ' + amount(included) : '');
    await frame.getByText(taxLine, { exact: true }).waitFor();
    await frame.getByText('Total ' + amount(expectedCharge), { exact: true }).waitFor();
    assert.equal(await number.inputValue(), '4242424242424242', 'Address changes preserve card entry.');
    if (order.tipAmount === 0) {
      await zip.fill('97201');
      await frame.getByText('Film tax $0.00', { exact: true }).waitFor();
      expectedCharge = order.amount;
    }
  }
  await frame.getByRole('button', { name: 'Pay ' + amount(expectedCharge), exact: true }).waitFor();
  if (retry) {
    // Model a publisher resizing its iframe while the keyboard is up and CVC is focused.
    const cvc = frame.frameLocator('iframe[title="Test payment details"]').getByLabel('Security code');
    await cvc.focus();
    // Mobile engines can shrink the visual viewport without resizing the iframe.
    const actionBottom = await frame.locator('#confirm-payment').evaluate(button => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 150 });
      try {
        viewport.dispatchEvent(new Event('resize'));
        return button.getBoundingClientRect().bottom;
      } finally {
        delete viewport.height;
        viewport.dispatchEvent(new Event('resize'));
      }
    });
    assert.ok(actionBottom <= 150, 'Pay must remain in the keyboard-reduced viewport.');
    await checkoutFits(frame, [390, 150]);
    assert.ok(await cvc.evaluate(input => document.activeElement === input));
    order.declineNext = true;
    await submit.click();
    const error = frame.getByRole('alert').filter({ hasText: 'The test card was declined. Try another card.' });
    await error.waitFor();
    assert.ok(await error.evaluate(node => {
      const box = node.getBoundingClientRect();
      return document.activeElement === node && box.top >= document.querySelector('#checkout-scroll').getBoundingClientRect().top - 1 &&
        box.bottom <= document.querySelector('#confirm-payment').getBoundingClientRect().top;
    }));
    assert.equal(await number.inputValue(), '4242424242424242');
    assert.equal(await email.inputValue(), 'stream-viewer@example.test');
    assert.equal(order.submissions, 0);
    await number.fill('5555555555554444');
  }
  const before = order.attempts;
  await submit.click({ trial: true });
  // Consecutive submit events simulate a click and keyboard submit together.
  await frame.locator('#card-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await waitFor(() => order.pendingChecks > 0, 'A submitted payment must be checked with Stream.');
  assert.equal(order.attempts, before + 1, 'Concurrent submits must confirm once.');
  assert.equal(order.submissions, 1);
  assert.equal(order.charged, expectedCharge);
  assert.equal(await frame.locator('#ownership').isHidden(), true);
  assert.ok(await frame.locator('video').evaluate((video, newTab) =>
    video.duration <= 10.1 || (newTab && Number.isNaN(video.duration) && (!video.currentSrc || video.currentSrc.endsWith('/preview.mp4'))), newTab));
  await confirm(order.id);
  // Bank settlement happens independently after the merchant submits.
  if (await frame.getByRole('button', { name: 'Check payment' }).isVisible()) {
    await frame.getByRole('button', { name: 'Check payment' }).click();
  }
}

async function complete(frame, kind, { blockAutoplay = false, retry = false, sizes = [], beforeEntry } = {}) {
  if (blockAutoplay) await frame.locator('video').evaluate(video => {
    video.play = () => {
      delete video.play;
      return Promise.reject(new DOMException('User gesture required', 'NotAllowedError'));
    };
  });
  await frame.locator('#' + kind).click();
  const id = new URL(frame.url()).pathname.split('/').at(-1);
  if (id === 'legacy') {
    const provider = frame.frameLocator('iframe[title="Legacy test card form"]');
    await provider.getByRole('button', { name: 'Submit legacy payment' }).click({ timeout: 15000 }).catch(async cause => {
      const state = await frame.evaluate(() => ({
        status: document.querySelector('#status').textContent, checkout: !document.querySelector('#payment').hidden,
        children: [...document.querySelectorAll('iframe')].map(child => child.title),
        providerLoaded: typeof window.Stripe === 'function'
      }));
      throw new Error('Legacy form unavailable: ' + JSON.stringify(state), { cause });
    });
  } else {
    await frame.frameLocator('iframe[title="Test payment details"]').getByLabel('Card number').waitFor();
    const order = [...orders.values()].findLast(order => order.offer.id === id && order.kind === kind && order.status === 'pending');
    assert.ok(order);
    if (beforeEntry) await beforeEntry(order);
    await payByCard(frame, order, { retry, sizes });
  }
  if (blockAutoplay) {
    await frame.getByText('Select Play film to watch.', { exact: true }).waitFor();
    await frame.getByRole('button', { name: 'Play film' }).click();
  }
  await frame.waitForFunction(() => {
    const video = document.querySelector('video');
    return video.duration > 100 && video.currentTime > .25 && !video.paused;
  }, null, { polling: 100 });
}

async function checkBankReturn(context, storage) {
  const count = orders.size;
  const site = await context.newPage();
  await site.goto(host + '/builder/url');
  const player = site.frameLocator('iframe').first();
  await player.locator('#download[target]').waitFor({ state: 'attached' });
  await player.locator('#rent').click();
  await player.locator('#confirm-payment').waitFor();
  const [tab] = await Promise.all([context.waitForEvent('page'), player.locator('#checkout-tab').click()]);
  await tab.locator('#confirm-payment').waitFor();
  const order = [...orders.values()].at(-1);
  assert.equal(orders.size, count + 1);
  // Exercise a full navigation away and back. A successful redirect alone
  // cannot unlock playback, even when the tab remembers the order.
  await tab.route('https://bank.example.test/**', route => route.fulfill({ body: 'Bank authentication' }));
  await tab.goto('https://bank.example.test/confirm');
  await tab.goto(app + '/embed/second?order=' + order.id +
    '&redirect_status=succeeded&payment_intent=pi_fixture&payment_intent_client_secret=secret_fixture');
  await tab.getByText(storage ? /Payment is pending/ : /go back to the original player/).waitFor();
  assert.equal(tab.url(), app + '/embed/second');
  assert.equal(await tab.locator('body').getAttribute('data-access'), null);
  await confirm(order.id);
  if (storage) await tab.locator('body[data-access="rent"]').waitFor();
  else {
    await tab.goto(app + '/embed/second?poster=marquee&payment_intent_client_secret=secret_fixture');
    await tab.locator('#download[target]').waitFor({ state: 'attached' });
    assert.equal(tab.url(), app + '/embed/second?poster=marquee');
    assert.equal(await tab.locator('body').getAttribute('data-access'), null);
  }
  await tab.close();
  await player.locator('body[data-access="rent"]').waitFor();
  assert.equal(orders.size, count + 1);
  await site.close();
}

async function checkBuilders(context) {
  const page = await context.newPage();
  const count = orders.size;
  async function builder(mode, id = 'second') {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(host + '/builder/' + mode);
    const player = () => page.frame({url: url => url.pathname === '/embed/' + id});
    await waitFor(player, 'The builder must load the player.');
    const frame = player();
    if (mode === 'restricted') {
      const address = frame.locator('#player-fallback input');
      await address.waitFor();
      assert.equal(await address.inputValue(), frame.url());
      assert.ok(await frame.locator('#play').isHidden());
    } else {
      await frame.locator('#download[target]').waitFor({ state: 'attached' });
      assert.equal(await frame.locator('#player-fallback').count(), 0);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    return frame;
  }
  async function move(frame) {
    const [tab] = await Promise.all([context.waitForEvent('page'), frame.locator('#checkout-tab').click()]);
    await frame.locator('#check-payment').waitFor();
    await tab.locator('#payment').waitFor();
    assert.equal(await tab.evaluate(() => window.opener === null && !location.hash && !location.search), true);
    assert.ok(await tab.locator('#checkout-tab').isHidden());
    assert.ok(await frame.locator('#card-form').isHidden());
    return tab;
  }
  await builder('restricted');
  await builder('url');
  await builder('stripped');
  const denied = await builder('blocked');
  await denied.locator('#rent').click();
  await denied.locator('#confirm-payment').waitFor();
  await denied.locator('#checkout-tab').click();
  await denied.getByText(/blocked the new tab/).waitFor();
  assert.ok(await denied.locator('#card-form').isVisible());

  const inside = await builder('nested');
  // In a 320 px WordPress page the bank prompt needed more than 430 px.
  assert.ok(await inside.evaluate(() => innerHeight >= 500));
  await inside.getByRole('slider').fill('15');
  await inside.locator('#buy').click();
  await inside.locator('#confirm-payment').waitFor();
  const order = [...orders.values()].at(-1);
  assert.equal(order.tipPercent, 15);
  await inside.locator('#payment-element iframe').dispatchEvent('error');
  await inside.getByText(/Open checkout in a new tab to try the same order/).waitFor();
  await fillCard(inside);
  const address = inside.frameLocator('iframe[title="Test billing details"]');
  await address.getByLabel('Street address').fill('10 Mock Lane');
  await address.getByLabel('ZIP code').fill('97201');
  await inside.locator('#confirm-payment').click();
  await inside.getByText(/This site blocked the form/).waitFor();
  assert.equal(order.attempts, 0);
  const tab = await move(inside);
  assert.equal(await tab.frameLocator('iframe[title="Test payment details"]').getByLabel('Card number').inputValue(), '');
  await tab.locator('#confirm-payment').waitFor();
  await tab.locator('#payment-element iframe').dispatchEvent('error');
  await tab.getByText(/Go back to the film and open checkout again/).waitFor();
  for (const width of [320, 390, 900]) {
    await tab.setViewportSize({width, height: 660});
    assert.ok(await tab.evaluate(() => {
      const pay = document.querySelector('#confirm-payment').getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth && pay.bottom <= innerHeight && pay.height >= 44;
    }));
  }
  await payByCard(tab.mainFrame(), order, { newTab: true });
  await inside.locator('#download button').waitFor();
  await tab.close();
  await inside.locator('#download button').click();
  await inside.getByText('Download requested.').waitFor();
  const [purchase] = await Promise.all([context.waitForEvent('page'), inside.getByRole('link', {name:'Open your purchase in a new tab'}).click()]);
  const [download] = await Promise.all([purchase.waitForEvent('download'), purchase.locator('#download button').click()]);
  assert.equal(hash(await readFile(await download.path())), expectedHash);
  assert.equal(orders.size, count + 2);
  await purchase.close();

  // A provider script blocked only inside the publisher must leave the same
  // order available, including a reserved single-use coupon.
  await page.route(library, route => route.abort('blockedbyclient'));
  const limited = await builder('nested');
  await limited.getByText('Have a coupon?', { exact: true }).click();
  await limited.getByLabel('Coupon code').fill('screening');
  await limited.locator('#rent').click();
  await limited.getByText(/The payment form didn’t load/).waitFor();
  const free = await move(limited);
  await free.getByText('Coupon SCREENING · $0.99 off').waitFor();
  await free.frameLocator('#stripe-checkout iframe').getByRole('button').click();
  await limited.getByRole('button', {name:'Play rental'}).waitFor();
  assert.ok(await limited.locator('#download-help').isHidden());
  assert.equal(orders.size, count + 3);
  await free.close();
  await page.unroute(library);

  // A sandbox can stop the location form before a payment session even exists.
  checkout.manualNmEnabled = true;
  const lineup = await builder('program', program.offer.id);
  await preview(lineup);
  await lineup.locator('#buy').click();
  await lineup.locator('#viewing-location').waitFor();
  await lineup.locator('#close-checkout').click();
  assert.ok(await lineup.locator('#check-payment').isHidden(), 'Cancelling before a location choice must not create a pending order.');
  await lineup.locator('#buy').click();
  await lineup.locator('#viewing-location').waitFor();
  const programTab = await move(lineup);
  await programTab.locator('#view-elsewhere').click();
  await programTab.locator('#confirm-payment').waitFor();
  const programOrder = [...orders.values()].at(-1);
  assert.equal(programOrder.offer.id, program.offer.id);
  await payByCard(programTab.mainFrame(), programOrder, { newTab: true });
  await lineup.locator('#download button').waitFor();
  const member = lineup.locator('.program-list li').last();
  await member.locator('.program-file').click();
  await member.getByRole('link', {name:'Open your purchase in a new tab'}).waitFor();
  assert.equal(orders.size, count + 4);
  await programTab.close();
  await page.close();
  checkout.manualNmEnabled = false;
  console.log('Builder frames passed with styles stripped, URL only, blocked pop-ups, blocked forms and storage, new-tab film and program payments, and download recovery.');
}

const browser = await chromium.launch({ channel: process.env.STREAM_BROWSER_CHANNEL || 'chromium',
  args: ['--host-resolver-rules=MAP js.stripe.com 127.0.0.1, MAP checkout.stripe.com 127.0.0.1'] });
try {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1280, height: 1440 } });
  await install(context);
  const page = await context.newPage();
  await page.goto(host);
  const frames = async () => Promise.all((await page.locator('iframe').elementHandles()).map(e => e.contentFrame()));
  let [renter, buyer, neighbor, legacy] = await frames();
  await renter.getByText('Restore access', { exact: true }).click();
  const email = renter.getByLabel('Email used at checkout');
  const send = renter.getByRole('button', { name: 'Send access link' });
  await email.fill('viewer@example.test');
  await send.click();
  const feedback = renter.locator('#restore-feedback');
  await feedback.getByText(/If this email has access/).waitFor();
  const [fieldBox, sendBox, feedbackBox] = await Promise.all([email, send, feedback].map(item => item.boundingBox()));
  assert.ok(sendBox.y - (fieldBox.y + fieldBox.height) >= 8);
  assert.ok(feedbackBox.y - (sendBox.y + sendBox.height) >= 8);
  await renter.getByText('Restore access', { exact: true }).click();
  await preview(renter, true);
  await preview(buyer);
  await preview(neighbor);
  await preview(legacy);
  assert.equal(requests.some(r => r.url === library), false, 'Preview must not contact Stripe');
  for (const selector of ['#tip-percent', '#buy']) {
    const box = await neighbor.locator(selector).evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight;
    });
    assert.ok(box, selector + ' fits in the 300 × 150 embed');
  }
  for (const frame of [renter, buyer]) {
    const tip = frame.getByRole('slider', { name: 'Optional tip', exact: true });
    assert.ok(await tip.isVisible());
    assert.equal(await tip.inputValue(), '10');
    assert.equal(await frame.locator('#rent').textContent(), 'Rent · $1.09');
    assert.equal(await frame.locator('#buy').textContent(), 'Buy · $3.29');
  }
  await renter.getByRole('slider').fill('0');
  assert.equal(await renter.locator('#rent').textContent(), 'Rent · $0.99');
  assert.equal(await buyer.locator('#tip-value').textContent(), '10%');
  interruptNext = true;
  await renter.locator('#rent').click();
  await renter.getByText('Checkout could not open.', { exact: false }).waitFor();
  assert.ok(await renter.locator('#rent').evaluate(button => document.activeElement === button));
  await buyer.locator('#rent').click();
  await buyer.frameLocator('iframe[title="Test contact details"]').getByLabel('Email').waitFor();
  await buyer.getByRole('button', { name: 'Back to film' }).click();
  assert.match(await renter.locator('#rent').textContent(), /0[.]99/);
  // Offer markup shows 99 cents. A newly opened order holds $1.49, and
  // reopening it must keep that total even after the seller changes to $1.89.
  offers.get('first').prices.rent = 149;
  opening = Promise.withResolvers();
  try {
    await renter.locator('#rent').click();
    await renter.getByText('Opening secure test checkout…', { exact: true }).waitFor();
    assert.equal(await renter.locator('#order-price').textContent(), '');
  } finally {
    opening.resolve();
    opening = undefined;
  }
  await renter.getByRole('button', { name: 'Pay $1.49', exact: true }).waitFor();
  await renter.getByRole('button', { name: 'Back to film' }).click();
  offers.get('first').prices.rent = 189;
  const held = [...orders.values()].find(order => order.offer.id === 'first');
  for (const altered of [{ currency: 'eur' }, { amount: held.amount + 1 }]) {
    mismatchedTotal = altered;
    await renter.locator('#rent').click();
    await renter.getByRole('alert').filter({ hasText: 'price has changed' }).waitFor();
    await fillCard(renter);
    assert.ok(await renter.locator('#confirm-payment').isDisabled());
    await renter.locator('#card-form').evaluate(form => form.requestSubmit());
    await renter.getByRole('button', { name: 'Back to film' }).click();
    assert.equal(held.attempts, 0);
  }
  await complete(renter, 'rent', { retry: true, sizes: [[320, 200], [375, 211], [390, 300], [900, 660], [390, 300]], beforeEntry(order) { assert.equal(order.amount, 149); } });
  await renter.locator('video').evaluate(video => { video.currentTime = 120; });
  await renter.waitForFunction(() => document.querySelector('video').currentTime > 120.25, null, { polling: 100 });
  await renter.waitForFunction(() => document.querySelector('video').currentTime > 121.5);
  await renter.locator('video').evaluate(video => video.pause());
  await waitFor(() => views.some(v => v.id === 'first' && v.kind === 'paid' && v.seconds >= 1), 'Real rental playback reports time on pause');
  const paidView = views.filter(v => v.id === 'first' && v.kind === 'paid');
  assert.equal(new Set(paidView.map(v => v.eventId)).size, 1);
  assert.ok(paidView.every(v => v.seconds < 120), 'Seeking past two minutes adds no watch time');
  assert.ok(views.filter(v => v.kind === 'preview').every(v => v.seconds === undefined));
  await renter.locator('video').evaluate(video => video.play());
  const subtitleMenu = renter.getByRole('combobox', { name: 'Subtitles' });
  const tv = renter.locator('#airplay');
  await subtitleMenu.focus();
  await subtitleMenu.press('Tab');
  assert.ok(await tv.evaluate(button => {
    const style = getComputedStyle(button);
    return document.activeElement === button && style.outlineStyle === 'solid' &&
      parseFloat(style.outlineOffset) <= -parseFloat(style.outlineWidth);
  }));
  // A mouse-opened system picker can return focus to the same button on Escape.
  await tv.dispatchEvent('pointerdown', { pointerType:'mouse' });
  await tv.press('Escape');
  assert.equal(await tv.evaluate(button => getComputedStyle(button).outlineStyle), 'none');
  await tv.press('Shift+Tab');
  await subtitleMenu.press('Tab');
  assert.equal(await tv.evaluate(button => getComputedStyle(button).outlineStyle), 'solid');
  await subtitleMenu.selectOption('s2');
  await renter.waitForFunction(() => [...document.querySelector('video').textTracks].some(track => track.activeCues?.[0]?.text === 'Paid caption'));
  await subtitleMenu.selectOption('s3');
  await waitFor(() => requests.some(request => request.url.endsWith('.ts?subtitle=s3')), 'Paid player requested the captioned segment');
  await renter.waitForFunction(() => { const v = document.querySelector('video'); return !v.paused && v.currentTime >= 120; }, null, {timeout: 10000})
    .catch(async cause => { throw new Error('Captioned rental seek: ' + JSON.stringify(await renter.evaluate(() => {
      const v = document.querySelector('video');
      return { time: v.currentTime, duration: v.duration, paused: v.paused, ready: v.readyState, selection: document.querySelector('#subtitles').value,
        status: document.querySelector('#status').textContent, modes: [...v.textTracks].map(t => [t.label, t.mode]) };
    })), { cause }); });
  await subtitleMenu.selectOption('');
  assert.equal(await renter.locator('#ownership').isHidden(), true);
  await buyer.getByRole('slider').fill('5');
  interruptNext = true;
  await buyer.locator('#buy').click();
  await buyer.getByText('Checkout could not open.', { exact: false }).waitFor();
  await buyer.getByRole('slider').fill('10');
  assert.match(await buyer.locator('#buy').textContent(), /3\.29/);
  // A different film price must not pass as a location-based change in tax.
  mismatchedTotal = { amount: 330 };
  await buyer.locator('#buy').click();
  await fillCard(buyer);
  const changedLocation = buyer.frameLocator('iframe[title="Test billing details"]');
  await changedLocation.getByLabel('Street address').fill('10 Mock Lane');
  await changedLocation.getByLabel('ZIP code').fill('87102');
  await buyer.getByRole('alert').filter({ hasText: 'price has changed' }).waitFor();
  assert.ok(await buyer.locator('#confirm-payment').isDisabled());
  await buyer.locator('#card-form').evaluate(form => form.requestSubmit());
  assert.equal([...orders.values()].findLast(order => order.offer.id === 'second').attempts, 0);
  await buyer.getByRole('button', { name: 'Back to film' }).click();
  await complete(buyer, 'buy', { sizes: [[375, 211]], async beforeEntry(order) {
    assert.deepEqual([order.filmAmount, order.tipAmount, order.amount], [299, 30, 329]);
    assert.equal(await buyer.locator('#order-tip').textContent(), 'Film $2.99 + Stream tip $0.30 (tax included)');
  } });
  await buyer.getByRole('combobox', { name: 'Subtitles' }).selectOption('s2');
  await buyer.waitForFunction(() => [...document.querySelector('video').textTracks].some(track => track.mode === 'showing' && track.cues?.length === 2));
  assert.equal(await legacy.locator('video').evaluate(video => video.ended && video.duration < 10.1), true);
  await (await legacy.frameElement()).evaluate(iframe => { iframe.width = 320; iframe.height = 200; });
  await legacy.locator('#rent').click();
  await legacy.frameLocator('iframe[title="Legacy test card form"]').getByRole('button', { name: 'Submit legacy payment' }).waitFor();
  await legacy.getByRole('button', { name: 'Back to film' }).click();
  await legacy.getByRole('slider').fill('15');
  await complete(legacy, 'rent');
  assert.equal(await legacy.locator('#ownership').isHidden(), true);
  assert.equal(await neighbor.locator('video').evaluate(video => video.ended && video.duration < 10.1), true);
  assert.equal(context.pages().length, 1);
  assert.equal(page.url(), host + '/');
  assert.equal(orders.size, 6);
  assert.deepEqual([...orders.values()].filter(o => o.tipAmount && o.status === 'paid').map(o => [o.kind, o.tipAmount]), [['buy', 30], ['rent', 15]]);
  assert.equal([...orders.values()].filter(o => o.status === 'expired').length, 2);
  assert.equal(new Set([...orders.values()].filter(o => o.offer.id === 'second').map(o => o.kind)).size, 2);

  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }),
    buyer.getByRole('button', { name: 'Download film' }).click()]).catch(async error => {
    throw new Error('Download failed: ' + JSON.stringify({ downloadResponses, downloadChecks,
      status: await buyer.locator('#status').textContent() }), { cause: error });
  });
  assert.equal(hash(await readFile(await download.path())), expectedHash);
  assert.ok(downloadChecks > 0);
  assert.ok(requests.some(r => r.url === app + '/film/second/download' && r.method === 'POST'));
  await buyer.getByText('Save purchase link', { exact: true }).click();
  const recovery = await buyer.getByLabel('Private purchase link').inputValue();
  await page.reload();
  [renter, buyer, neighbor] = await frames();
  await buyer.getByRole('button', { name: 'Download film' }).waitFor();
  await renter.getByRole('button', { name: 'Play rental' }).waitFor();
  assert.equal(await neighbor.locator('#purchase').isHidden(), true);
  assert.equal(await renter.locator('#tip-percent').inputValue(), '0', 'Reload retains the viewer’s opt-out');
  assert.equal(await buyer.locator('#tip-percent').inputValue(), '10');

  const [legacyToken] = [...orders].find(([, order]) => order.offer.id === 'legacy' && order.status === 'paid');
  const bookmark = await context.newPage();
  await bookmark.goto(app + '/pay/legacy#' + legacyToken);
  await bookmark.getByRole('button', { name: 'Play rental' }).waitFor();
  assert.equal(bookmark.url(), app + '/embed/legacy');
  assert.equal(await bookmark.locator('#ownership').isHidden(), true);
  await bookmark.close();

  const isolated = await browser.newContext({ serviceWorkers: 'block' });
  await install(isolated);
  await isolated.addInitScript(() => {
    for (const key of ['sessionStorage', 'localStorage']) Object.defineProperty(window, key, { get() { throw Error('Storage disabled'); } });
  });
  const recovered = await isolated.newPage();
  await recovered.goto(recovery);
  await recovered.getByRole('button', { name: 'Download film' }).waitFor();
  assert.equal(new URL(recovered.url()).hash, '');
  const privatePage = await isolated.newPage();
  const blocked = new Set();
  await privatePage.route(/\/(audience\.js|watch-time\.js|view)$/, route => {
    blocked.add(new URL(route.request().url()).pathname.split('/').pop());
    return route.abort('blockedbyclient');
  });
  await privatePage.goto(host);
  const privateFrame = await (await privatePage.locator('iframe').first().elementHandle()).contentFrame();
  await preview(privateFrame);
  await privateFrame.getByRole('slider').fill('0');
  await complete(privateFrame, 'buy', { blockAutoplay: true });
  await privateFrame.getByRole('button', { name: 'Download film' }).waitFor();
  assert.deepEqual(blocked, new Set(['audience.js', 'watch-time.js', 'view']));

  checkout.manualNmEnabled = true;
  offers.get('second').previewSeconds = 0;
  const nm = await context.newPage();
  await nm.setViewportSize({ width:320, height:240 });
  await nm.goto(app + '/embed/second');
  await nm.locator('#rent').waitFor();
  assert.ok(await nm.locator('#start-video').isHidden() && await nm.locator('#play').isHidden());
  assert.ok(await nm.locator('video').evaluate(v => !v.controls && !v.hasAttribute('src')));
  await nm.locator('#rent').click();
  await nm.locator('#view-in-nm').click();
  await nm.locator('#viewing-street').fill('1 Civic Plaza NW');
  await nm.locator('#viewing-city').fill('Albuquerque');
  await nm.locator('#viewing-postal').fill('87102');
  assert.ok(await nm.locator('#continue-to-payment').evaluate(button => {
    const rect = button.getBoundingClientRect();
    return rect.height >= 44 && rect.bottom <= innerHeight && rect.top >= 0 && document.documentElement.scrollWidth === innerWidth;
  }));
  await nm.setViewportSize({ width:375, height:680 });
  await nm.locator('#continue-to-payment').click();
  await nm.getByRole('button', { name:'Pay $1.17', exact:true }).waitFor();
  await nm.getByText('Film tax $0.08 · Tax included in tip $0.01').waitFor();
  assert.ok(await nm.locator('#billing-location').isHidden());
  assert.ok(!await nm.evaluate(() => JSON.stringify(sessionStorage).includes('Civic Plaza')));
  const manual = [...orders.values()].at(-1);
  await nm.locator('#close-checkout').click();
  await nm.locator('#rent').click();
  await nm.getByRole('button', { name:'Pay $1.17', exact:true }).waitFor();
  assert.equal([...orders.values()].at(-1),manual);
  await nm.locator('#change-location').click();
  await nm.locator('#view-in-nm').click();
  await nm.locator('#viewing-street').fill('Unresolved street');
  await nm.locator('#continue-to-payment').click();
  await nm.getByRole('heading', { name:'Viewing address' }).waitFor();
  await nm.getByText('Confirm your viewing address to calculate tax.').waitFor();
  assert.equal(manual.status,'expired');
  await nm.locator('#change-location').click();
  await nm.locator('#view-elsewhere').click();
  await nm.getByRole('heading', { name:'Billing address' }).waitFor();
  await nm.close();

  checkout.manualNmEnabled = false;
  const couponContext = await browser.newContext({serviceWorkers:'block'});
  await install(couponContext);
  const comp = await couponContext.newPage();
  await comp.goto(app + '/embed/second');
  await comp.locator('#buy').waitFor();
  await comp.getByText('Have a coupon?',{exact:true}).click();
  await comp.getByLabel('Coupon code').fill('unknown');
  await comp.locator('#buy').click();
  await comp.getByText('That coupon is unavailable for this offer.').waitFor();
  await comp.getByLabel('Coupon code').fill('screening');
  await comp.locator('#rent').click();
  await comp.getByText('Coupon SCREENING · $0.99 off').waitFor();
  const heldRental = [...orders.values()].at(-1);
  await comp.locator('#close-checkout').click();
  await comp.locator('#buy').click();
  await comp.getByText('Coupon SCREENING · $2.99 off').waitFor();
  assert.equal(heldRental.status,'expired');
  assert.equal(await comp.locator('#order-price').textContent(),'$0.00');
  await comp.frameLocator('#stripe-checkout iframe').getByRole('button').click();
  await comp.locator('#download button').waitFor();
  assert.equal(await comp.locator('#card-form').isHidden(),true);
  await couponContext.close();

  // Fixed publisher slots exercise both layouts without moving a live payment iframe under the pointer.
  const layouts = await context.newPage();
  await layouts.goto(host + '/program-layout');
  const layoutFrames = await Promise.all((await layouts.locator('iframe').elementHandles()).map(element => element.contentFrame()));
  assert.equal(layoutFrames.length, 2);
  await checkProgramLayout(layoutFrames);
  await layouts.close();
  // The native WebKit toolbar keeps its PiP button and reserves space for volume.
  const safari = await context.newPage();
  await safari.addInitScript(() => { HTMLVideoElement.prototype.webkitShowPlaybackTargetPicker = () => {}; });
  await safari.goto(app + '/embed/first');
  await safari.locator('video').evaluate(video => { video.muted = true; });
  await safari.locator('#play').click();
  const cc = safari.getByRole('combobox', { name:'Subtitles' });
  await cc.waitFor();
  await safari.locator('video').evaluate(video => video.pause());
  for (const [width, height] of [[320, 200], [750, 600]]) {
    await safari.setViewportSize({ width, height });
    const video = await safari.locator('video').boundingBox();
    const captions = await cc.boundingBox();
    assert.ok(await safari.locator('#picture-in-picture').isHidden());
    assert.ok(captions.x >= video.x && captions.y >= video.y && captions.height >= 44);
    assert.ok(captions.x + captions.width <= video.x + video.width - 55);
    assert.ok(captions.y + captions.height <= video.y + video.height);
  }
  await safari.close();
  await checkBuilders(isolated);
  await checkBankReturn(isolated, false);
  const returning = await browser.newContext({ serviceWorkers: 'block' });
  await install(returning);
  await checkBankReturn(returning, true);
  await returning.close();
  const programPage = await context.newPage();
  await programPage.goto(host);
  const programFrame = programPage.frame({url:url=>url.pathname === '/embed/' + program.offer.id});
  const adjacent = programPage.frame({url:app + '/embed/first'});
  await checkProgramPlayer({ frame:programFrame, neighbor:adjacent, app, fixture:program, preview, complete, context, requests });
  const programViews = views.filter(v => v.id === program.offer.id && v.kind === 'paid');
  assert.ok(programViews.some(v => v.seconds >= 1));
  assert.equal(new Set(programViews.map(v => v.memberId)).size, program.offer.lineup.length);
  assert.ok(programViews.every(v => v.memberId && Number.isInteger(v.seconds)));
  await programPage.close();
  for (const [token, order] of orders) {
    assert.ok(!requests.some(({ url, referrer }) => [url, referrer].some(address =>
      address.includes(token) || (order.receipt && address.includes(order.receipt)))), 'A private credential appeared in a URL or referrer');
  }
  console.log('Inline checkout passed at 320×200, 375×211, 390×300, keyboard-sized 390×150, and 900×660: coupon correction and free checkout, uploaded SDH playback, location-based tax, inclusive and zero tips, visible Pay, held prices, correction, duplicate submit, delayed settlement, legacy checkout, independent embeds, 120-second seek, program order, previous/next, caption carryover, ZIP, download and recovery.');
} finally {
  await browser.close();
  await Promise.all([player, publisher].map(server => new Promise(resolve => server.close(resolve))));
  film.close();
  await rm(directory, { recursive: true, force: true });
}
