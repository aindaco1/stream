import { stripeScript } from './stripe-script.js';
import { currency, displayOfferPrices, offerTerms, rentalLength } from './offer-display.js';

const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const kinds = ['rent', 'buy'];
function read(store, key) {
  try { return window[store].getItem(key); } catch { return null; }
}

function write(store, key, value) {
  if (!key) return;
  try {
    if (value === null) window[store].removeItem(key);
    else window[store].setItem(key, value);
  } catch { /* Storage can be disabled in a publisher's iframe. */ }
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function postToken(film, path, token) {
  const json = typeof token !== 'string';
  const response = await fetch('/film/' + encodeURIComponent(film) + '/' + path, {
    method: 'POST', headers: { 'Content-Type': json ? 'application/json' : 'text/plain' }, body: json ? JSON.stringify(token) : token,
    credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(json ? 35000 : 15000)
  });
  if (!response.ok) {
    const error = new Error('Request unavailable');
    if (json && [409,422].includes(response.status)) {
      const problem = await response.json().catch(() => null);
      error.code = problem?.code;
      if (error.code === 'coupon_invalid' && typeof problem.message === 'string') error.message = problem.message;
    }
    throw error;
  }
  return response.json();
}

// Window.length and indexed child windows are readable across origins. Scope
// storage by position so two copies of a film can run separate checkouts.
function viewerSlot(film) {
  const position = [];
  let child = window;
  while (child !== child.parent) {
    const parent = child.parent;
    let index = 0;
    while (index < parent.length && parent[index] !== child) index++;
    position.unshift(index);
    child = parent;
  }
  const publisher = document.referrer ? new URL(document.referrer).origin : '';
  return 'stream:order:' + film + ':' + publisher + ':' + position.join('.');
}

// Only the new viewer tab and its launching player share this port. Nothing
// private travels through the publisher, a URL or shared browser storage.
const handoffTimeout = 15000;
export async function receiveCheckout(film, revision) {
  const source = window.opener;
  window.opener = null;
  if (!source) return;
  const { port1, port2 } = new MessageChannel();
  try {
    return await new Promise(resolve => {
      const timeout = setTimeout(resolve, handoffTimeout);
      port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        resolve(kinds.includes(data?.kind) && validToken(data.token) ? data : undefined);
      };
      source.postMessage({ type: 'stream:checkout', film, revision }, location.origin, [port2]);
    });
  } finally {
    port1.close();
  }
}

export function attachViewerCheckout(film, returnedToken, onPaid, currentRevision, transfer) {
  const testMode = document.body.dataset.paymentMode !== 'live';
  const rentalLabel = testMode ? 'Test rental' : 'Rental';
  const purchaseLabel = testMode ? 'Test purchase' : 'Purchase';
  const byId = id => document.getElementById(id);
  const panel = byId('purchase');
  const payment = byId('payment');
  const ownership = byId('ownership');
  const tab = byId('checkout-tab');
  const downloadHelp = byId('download-help');
  const embedded = window !== window.top;
  let cancelHandoff;
  const status = byId('status');
  const statusHome = status.parentElement;
  const hours = Number(document.body.dataset.rentalHours) || 48;
  const publishedRevision = currentRevision?.();
  const program = document.body.classList.contains('is-program');
  const refresh = byId('refresh-program');
  refresh.addEventListener('click', () => location.reload());
  const accessTools = byId('access-tools');
  const restoreTools = byId('restore-tools');
  restoreTools.hidden = document.body.dataset.emailRecovery !== 'true';
  const check = byId('check-payment');
  const download = byId('download');
  const target = document.createElement('iframe');
  target.title = 'File download';
  target.hidden = true;
  const offers = kinds.filter(kind => /^[1-9]\d*$/.test(document.body.dataset[kind]));
  let slot;
  try { slot = viewerSlot(film); } catch { /* An isolated frame can still use memory. */ }
  const saved = slot && read('sessionStorage', slot);
  let attempts = {};
  try { attempts = JSON.parse(saved) || {}; } catch { /* Earlier players stored just a rental token. */ }
  if (validToken(saved)) attempts = { rent: saved, active: 'rent' };
  if (transfer) {
    const { kind, token, tip, coupon, needsLocation } = transfer;
    attempts = { active: kind, [kind]: token, [kind + 'Tip']: tip, [kind + 'Coupon']: coupon,
      [kind + 'Opened']: needsLocation ? undefined : token, [kind + 'NeedsLocation']: needsLocation };
  }
  const knownPurchase = slot && read('localStorage', slot + ':purchase');
  const knownRental = slot && read('localStorage', slot + ':rent');
  const activeKind = kinds.includes(attempts.active) ? attempts.active : 'rent';
  const coupon = byId('coupon-code');
  if (coupon) coupon.value = attempts[activeKind + 'Coupon'] || '';
  const tip = byId('tip-percent');
  // Orders opened before tips were available have a token and a zero tip.
  const priorTip = validToken(attempts[activeKind]) ? (attempts[activeKind + 'Tip'] ?? 0) : tip.defaultValue;
  tip.value = String(attempts.selectedTip ?? priorTip);
  const starts = new Map();
  const salesTerritory = document.body.dataset.salesTerritory;
  const manualNm = document.body.dataset.manualNm === 'true';
  const locationForm = byId('viewing-location');
  const nmFields = byId('nm-location-fields');
  const changeLocation = byId('change-location');
  let finishLocation;
  let activeFormKind;
  const address = new URL(location.href);
  const returnId = address.searchParams.get('order');
  const authSlot = id => 'stream:authentication:' + film + ':' + id;
  let returned;
  if (returnId) {
    try { returned = JSON.parse(read('sessionStorage', authSlot(returnId))); } catch { /* The original player owns the attempt. */ }
  }
  // A site can drop the order parameter on return. Still remove payment details.
  const paymentParams = ['order', 'redirect_status', 'payment_intent', 'payment_intent_client_secret'];
  if (paymentParams.some(key => address.searchParams.has(key))) {
    for (const key of paymentParams) address.searchParams.delete(key);
    history.replaceState(history.state, '', address.pathname + address.search);
  }
  let token = [transfer?.token, returnedToken, ...(returnId ? [returned?.token] : [knownPurchase, attempts[activeKind], knownRental])].find(validToken);
  if (returnId && token && kinds.includes(returned?.kind)) {
    attempts[returned.kind] = token;
    attempts.active = returned.kind;
    write('sessionStorage', slot, JSON.stringify(attempts));
  }
  if (returnId && !token) {
    status.textContent = 'If you opened a new tab, go back to the original player and choose Check payment.' +
      (restoreTools.hidden ? '' : ' Otherwise, use Restore access with your checkout email.');
  }
  let unlocked;
  let generation = 0;
  let instance;
  let checking;
  let timer;
  let delay = 0;
  const delays = [1500, 3000, 5000, 8000, 12000, 20000, 30000];

  function persist() { write('sessionStorage', slot, JSON.stringify(attempts)); }

  function startOrder(kind, attempt, percent, viewingAddress) {
    if (starts.has(attempt)) return starts.get(attempt);
    const programRevision = currentRevision?.();
    const couponCode = attempts[kind + 'Coupon'] || undefined;
    const data = programRevision || viewingAddress || couponCode
      ? { token: attempt, couponCode, tipPercent: percent, viewingAddress: viewingAddress || undefined, programRevision }
      : attempt + (percent ? ' ' + percent : '');
    const opening = postToken(film, kind === 'rent' ? 'checkout' : 'buy', data)
      .then(result => {
        if (attempts[kind] === attempt) {
          attempts[kind + 'Opened'] = attempt;
          persist();
        }
        return result;
      }).catch(error => {
        if (error.code === 'coupon_invalid' && attempts[kind] === attempt) {
          delete attempts[kind];
          if (token === attempt) token = undefined;
          persist();
        }
        throw error;
      }).finally(() => starts.delete(attempt));
    starts.set(attempt, opening);
    return opening;
  }

  // Keyboard changes can shrink only the visual viewport of a mobile embed.
  const viewport = window.visualViewport;
  function fitKeyboard() {
    if (viewport && viewport.scale === 1 && viewport.height < window.innerHeight) {
      document.body.style.setProperty('--checkout-viewport', Math.floor(viewport.height) + 'px');
    } else document.body.style.removeProperty('--checkout-viewport');
  }

  function closeForm() {
    generation++;
    cancelHandoff?.();
    tab.hidden = true;
    tab.disabled = false;
    tab.onclick = null;
    finishLocation?.();
    changeLocation.hidden = true;
    instance?.destroy();
    instance = undefined;
    payment.hidden = true;
    document.body.classList.remove('paying');
    viewport?.removeEventListener('resize', fitKeyboard);
    document.body.style.removeProperty('--checkout-viewport');
    byId('stripe-checkout').replaceChildren();
    if (status.parentElement !== statusHome) statusHome.append(status);
  }

  function openInTab(kind, rememberAttempt) {
    if (cancelHandoff || instance?.confirming) return;
    let child;
    try { child = window.open('/embed/' + encodeURIComponent(film) + '#checkout', '_blank'); }
    catch { /* A sandbox can deny a new window. */ }
    if (!child) {
      status.textContent = 'This site blocked the new tab. Continue here or allow pop-ups for this site and try again.';
      return;
    }
    tab.disabled = true;
    status.textContent = 'Opening the same checkout in a new tab…';
    const timeout = setTimeout(() => {
      cancelHandoff();
      status.textContent = 'The new tab couldn’t connect. You can still finish checkout here.';
    }, handoffTimeout);
    cancelHandoff = () => {
      window.removeEventListener('message', ready);
      clearTimeout(timeout);
      tab.disabled = Boolean(instance?.confirming);
      cancelHandoff = undefined;
    };
    function ready({ origin, source, data, ports }) {
      if (origin !== location.origin || source !== child || data?.type !== 'stream:checkout' || !ports[0]) return;
      const port = ports[0];
      if (instance?.confirming || data.film !== film || data.revision !== currentRevision?.()) {
        cancelHandoff();
        port.postMessage(null);
        port.close();
        status.textContent = 'Checkout changed. Review your order here before continuing.';
        return;
      }
      if (finishLocation) rememberAttempt(true);
      port.postMessage({ kind, token, tip: attempts[kind + 'Tip'], coupon: attempts[kind + 'Coupon'],
        needsLocation: attempts[kind + 'NeedsLocation'] });
      port.close();
      closeForm();
      showOffer();
      status.textContent = 'Finish checkout in the new tab. Once you’ve paid, you can watch here.';
      check.focus();
      schedule();
    }
    window.addEventListener('message', ready);
  }

  // Some website builders allow clicks but suppress the form's submit event.
  // Point to the fallback without submitting or opening another tab ourselves.
  for (const button of [byId('confirm-payment'), byId('continue-to-payment')]) {
    let pending;
    button.form.addEventListener('submit', () => clearTimeout(pending));
    button.addEventListener('click', () => {
      if (tab.hidden || button.form.matches(':invalid')) return;
      pending = setTimeout(() => {
        if (tab.hidden || tab.disabled) return;
        status.textContent = 'This site blocked the form. Open checkout in a new tab to continue.';
        tab.focus();
      }, 0);
    });
  }

  function showLocation(retry) {
    locationForm.hidden = false;
    if (salesTerritory === 'US-NM') {
      byId('view-elsewhere').hidden = true;
      locationForm.querySelector('fieldset').hidden = true;
      nmFields.querySelector('p').textContent = 'This offer is available in New Mexico. Enter the address where you’ll watch.';
    }
    if (retry || salesTerritory === 'US-NM') byId('view-in-nm').click();
    else byId('view-in-nm').focus();
    return new Promise(resolve => {
      finishLocation = address => {
        locationForm.hidden = true;
        nmFields.hidden = true;
        byId('view-in-nm').setAttribute('aria-expanded', 'false');
        byId('continue-to-payment').hidden = true;
        finishLocation = undefined;
        resolve(address);
      };
    });
  }

  byId('view-in-nm').addEventListener('click', () => {
    nmFields.hidden = false;
    byId('view-in-nm').setAttribute('aria-expanded', 'true');
    byId('continue-to-payment').hidden = false;
    byId('viewing-street').focus();
  });
  byId('view-elsewhere').addEventListener('click', () => finishLocation?.(null));
  locationForm.addEventListener('submit', event => {
    event.preventDefault();
    if (nmFields.hidden) return;
    finishLocation?.({ country: 'US', state: 'NM', line1: byId('viewing-street').value.trim(),
      city: byId('viewing-city').value.trim(), postalCode: byId('viewing-postal').value.trim() });
  });
  changeLocation.addEventListener('click', () => open(activeFormKind, true));

  function showOffer() {
    const canUpgrade = unlocked?.kind === 'rent' && (!program || publishedRevision === unlocked.revision);
    const salesClosed = salesTerritory === 'closed';
    const available = !salesClosed && refresh.hidden ? offers.filter(kind => !unlocked || (canUpgrade && kind === 'buy')) : [];
    check.hidden = !payment.hidden || !token || token === unlocked?.token;
    panel.hidden = !available.length && check.hidden && refresh.hidden && (!salesClosed || unlocked);
    byId('tip-choice').hidden = !available.length;
    if (coupon) coupon.closest('details').hidden = !available.length || !payment.hidden;
    displayOfferPrices(available, program, !payment.hidden);
    byId('terms').textContent = offerTerms(available, program, hours, testMode, salesClosed && !unlocked);
  }

  function schedule() {
    clearTimeout(timer);
    if (token && token !== unlocked?.token && delay < delays.length) {
      timer = setTimeout(() => inspect(false), delays[delay++]);
    }
  }

  async function inspect(manual, startPlayback = false) {
    const attempt = token;
    if (!attempt || checking === attempt) return;
    checking = attempt;
    check.disabled = true;
    clearTimeout(timer);
    if (manual) status.textContent = 'Checking your payment…';
    try {
      const result = await postToken(film, 'order', attempt);
      if (attempt !== token) return;
      if (result.status === 'paid' && kinds.includes(result.kind) && typeof result.receipt === 'string' && result.receipt) {
        const changed = unlocked?.token !== attempt;
        const watchNow = startPlayback || !payment.hidden;
        closeForm();
        unlocked = { token: attempt, kind: result.kind, revision: result.program?.revision };
        attempts[result.kind] = attempt;
        delete attempts[result.kind + 'NeedsLocation'];
        attempts.active = result.kind;
        persist();
        const buying = result.kind === 'buy';
        write('localStorage', slot && slot + (buying ? ':purchase' : ':rent'), attempt);
        ownership.hidden = !buying;
        accessTools.hidden = false;
        restoreTools.hidden = true;
        byId('tv-help').hidden = buying || Boolean(document.body.dataset.program);
        byId('save-label').textContent = buying ? 'Save purchase link' : 'Watch on another device';
        accessTools.querySelector('label').textContent = buying ? 'Private purchase link' : 'Private rental link';
        byId('access-link').value = location.origin + '/embed/' + encodeURIComponent(film) + '#attempt=' + attempt;
        downloadHelp.hidden = true;
        if (buying && embedded) downloadHelp.querySelector('a').href = byId('access-link').value;
        byId('rental-end').textContent = !buying && result.expiresAt ? 'Rental ends ' + new Date(result.expiresAt * 1000).toLocaleString() + '.' : '';
        if (result.title) byId('film-title').textContent = result.title;
        showOffer();
        if (changed) onPaid(result, watchNow);
      } else if (['expired', 'revoked', 'suspended'].includes(result.status)) {
        closeForm();
        if (unlocked?.token === attempt) {
          unlocked = undefined;
          byId('access-link').value = '';
          downloadHelp.hidden = true;
          downloadHelp.querySelector('a').removeAttribute('href');
          ownership.hidden = accessTools.hidden = true;
          document.dispatchEvent(new Event('stream-access-ended'));
        }
        restoreTools.hidden = document.body.dataset.emailRecovery !== 'true';
        if (result.status !== 'suspended') {
          for (const suffix of [':purchase', ':rent']) {
            if (read('localStorage', slot + suffix) === attempt) write('localStorage', slot + suffix, null);
          }
          for (const kind of kinds) if (attempts[kind] === attempt) delete attempts[kind];
        }
        persist();
        token = result.status === 'suspended' ? attempt : unlocked?.token;
        status.textContent = result.status === 'suspended' ? 'Access is paused while the payment is disputed. You can check again later.' :
          result.status === 'revoked' ? 'Access has ended for this payment.' : 'This payment or rental has expired.';
        showOffer();
      } else if (result.status === 'pending') {
        if (manual || delay >= delays.length) {
          check.hidden = false;
          status.textContent = 'Payment is pending. Finish checkout or check again in a moment.';
        }
      } else throw new Error('Order unavailable');
    } catch {
      if (attempt === token) {
        check.hidden = false;
        status.textContent = 'We couldn\'t confirm your payment. Choose Check payment to try again.';
      }
    } finally {
      if (checking === attempt) {
        checking = undefined;
        check.disabled = false;
        schedule();
      }
    }
  }

  async function open(kind, editLocation = false) {
    closeForm();
    const run = generation;
    activeFormKind = kind;
    const percent = Number(tip.value);
    const code = (coupon?.value || '').replace(/\s+/g,'').toUpperCase();
    // Switching between Rent and Buy can reuse the last remaining coupon use.
    const active = attempts.active;
    const switchOffer = code && kinds.includes(active) && active !== kind && !validToken(attempts[kind]) &&
      validToken(attempts[active]) && attempts[active] !== unlocked?.token && attempts[active + 'Coupon'] === code;
    const previousKind = switchOffer ? active : kind;
    const previous = attempts[previousKind];
    tab.onclick = () => openInTab(kind, rememberAttempt);
    function rememberAttempt(needsLocation) {
      token = validToken(attempts[kind]) ? attempts[kind] : newToken();
      attempts[kind] = token;
      attempts[kind + 'Tip'] = percent;
      attempts[kind + 'Coupon'] = code;
      attempts[kind + 'NeedsLocation'] = needsLocation;
      attempts.active = kind;
      persist();
      return token;
    }
    delay = 0;
    payment.hidden = false;
    document.body.classList.add('paying');
    viewport?.addEventListener('resize', fitKeyboard);
    fitKeyboard();
    window.scrollTo(0, 0);
    const heading = byId('checkout-heading');
    heading.textContent = byId('film-title').textContent;
    byId('order-terms').textContent = kind === 'rent' ? rentalLabel + ' · ' + rentalLength(hours) + ' from payment' : purchaseLabel + ' · Watch and download';
    byId('order-price').textContent = '';
    byId('order-tip').hidden = true;
    byId('order-discount').hidden = true;
    byId('order-tax').textContent = '';
    byId('payment-feedback').append(status);
    heading.focus({ preventScroll: true });
    showOffer();
    status.textContent = '';
    clearTimeout(timer);
    try {
      const hasPrevious = validToken(previous);
      const needsLocation = attempts[previousKind + 'NeedsLocation'];
      const replace = hasPrevious && !needsLocation && (switchOffer || editLocation ||
        code !== (attempts[kind + 'Coupon'] || '') || Number(attempts[kind + 'Tip'] || 0) !== percent);
      let viewingAddress;
      const unconfirmedLocation = hasPrevious && attempts[kind + 'Nm'] && attempts[kind + 'Opened'] !== previous;
      const askLocation = !hasPrevious || replace || unconfirmedLocation || needsLocation;
      if (manualNm && askLocation) {
        // Switching tabs before the first order still requires a location
        // choice. Never copy an address or skip an existing order change.
        tab.hidden = !embedded || (hasPrevious && !needsLocation);
        viewingAddress = await showLocation(unconfirmedLocation);
        if (run !== generation) return;
        tab.hidden = true;
        cancelHandoff?.();
      }
      status.textContent = testMode ? 'Opening secure test checkout…' : 'Opening secure checkout…';
      if (replace) {
        // A closed form can still be waiting for Stripe to open the session.
        // Resolve its outcome before replacing the viewer's only recovery token.
        if (attempts[previousKind + 'Opened'] !== previous) await startOrder(previousKind, previous, Number(attempts[previousKind + 'Tip'] || 0));
        else await starts.get(previous);
        if (run !== generation) return;
        const prior = await postToken(film, 'abandon', previous);
        if (run !== generation) return;
        if (prior.status !== 'expired') {
          token = previous;
          if (prior.status === 'paid') { await inspect(true, true); return; }
          closeForm();
          showOffer();
          status.textContent = 'Your earlier payment is still processing. Check payment before trying again.';
          schedule();
          return;
        }
        delete attempts[previousKind];
      }
      if (askLocation) attempts[kind + 'Nm'] = Boolean(viewingAddress);
      const attempt = rememberAttempt(false);
      const result = await startOrder(kind, attempt, percent, viewingAddress);
      if (run !== generation) return;
      if (result.status === 'paid') { await inspect(true, true); return; }
      const marketplace = result.taxPolicy === 'marketplace-v1';
      const free = Boolean(result.couponCode) && result.filmAmount === 0 && result.amount === 0 && result.uiMode === 'embedded_page';
      if (!result.clientSecret || !result.publishableKey ||
          (marketplace ? result.account !== null || (!free && result.uiMode !== 'elements') : !result.account || result.taxPolicy)) {
        throw new Error('Checkout unavailable');
      }
      if (marketplace && (!Number.isSafeInteger(result.filmAmount) || result.filmAmount < (free ? 0 : 1) ||
          !Number.isSafeInteger(result.tipAmount) || result.tipAmount < 0 || result.filmAmount + result.tipAmount !== result.amount)) {
        throw new Error('Invalid offer');
      }
      if (kind === 'rent' && Number.isInteger(result.rentalHours)) byId('order-terms').textContent =
        rentalLabel + ' · ' + rentalLength(result.rentalHours) + ' from payment';
      if (typeof result.title === 'string' && result.title) heading.textContent = result.title;
      if (result.couponCode) {
        byId('order-discount').textContent = 'Coupon ' + result.couponCode + ' · ' + currency.format((result.listAmount - result.filmAmount) / 100) + ' off';
        byId('order-discount').hidden = false;
      }
      if (free) byId('order-price').textContent = currency.format(0);
      if (!marketplace && result.currency === 'usd' && Number.isSafeInteger(result.amount) && result.amount > 0) {
        byId('order-price').textContent = currency.format(result.amount / 100);
      }
      if (result.tipAmount > 0 || marketplace) {
        byId('order-tip').textContent = 'Film ' + currency.format(result.filmAmount / 100) + (result.tipAmount > 0
          ? ' + Stream tip ' + currency.format(result.tipAmount / 100) + (marketplace ? ' (tax included)' : '') : '');
        byId('order-tip').hidden = false;
      }
      tab.hidden = !embedded;
      const [, card] = await Promise.all([stripeScript(), result.uiMode === 'elements' ? import('/payment.js') : undefined]);
      if (run !== generation) return;
      const stripe = marketplace ? window.Stripe(result.publishableKey) : window.Stripe(result.publishableKey, { stripeAccount: result.account });
      const complete = () => {
        if (run !== generation) return;
        delay = 0;
        inspect(true, true);
      };
      let form;
      if (result.uiMode === 'elements') {
        if (result.kind !== kind || result.currency !== 'usd' || !Number.isSafeInteger(result.amount) || result.amount < 1 ||
            typeof result.title !== 'string' || !result.title || !/^[A-Za-z0-9_-]{1,128}$/.test(result.orderId || '')) {
          throw new Error('Invalid offer');
        }
        write('sessionStorage', authSlot(result.orderId), JSON.stringify({ kind, token: attempt }));
        form = card.createCardForm(stripe, result, () => {
          cancelHandoff?.();
          schedule();
        }, complete, viewingAddress);
      } else if (result.uiMode === 'embedded_page' || !result.uiMode) {
        schedule();
        form = await stripe.createEmbeddedCheckoutPage({ fetchClientSecret: async () => result.clientSecret, onComplete: complete });
      } else throw new Error('Unknown checkout type');
      if (run !== generation) { form.destroy(); return; }
      instance = form;
      await form.mount('#stripe-checkout');
      if (run === generation) {
        status.textContent = '';
        changeLocation.hidden = !(manualNm && marketplace);
        if (manualNm && marketplace) {
          heading.focus({ preventScroll:true });
          byId('checkout-scroll').scrollTop = 0;
        }
      }
    } catch (error) {
      if (run !== generation) return;
      if (!tab.hidden) {
        instance?.destroy();
        instance = undefined;
        status.textContent = 'The payment form didn’t load. Open checkout in a new tab to try the same order.';
        tab.focus();
        return;
      }
      closeForm();
      if (error.code === 'coupon_invalid' && coupon) {
        showOffer();
        coupon.closest('details').open = true;
        coupon.focus();
        status.textContent = error.message;
      } else if (program && error.code === 'program_revision_changed') {
        refresh.hidden = false;
        showOffer();
        status.textContent = 'This program has changed. Refresh to review the current lineup and price.';
        refresh.focus();
      } else {
        showOffer();
        byId(kind).focus();
        status.textContent = 'Checkout could not open. If you already tried to pay, choose Check payment. Otherwise, select the offer again.';
      }
    }
  }

  for (const kind of kinds) byId(kind).addEventListener('click', () => open(kind));
  tip.addEventListener('input', () => {
    attempts.selectedTip = Number(tip.value);
    persist();
    showOffer();
  });
  check.addEventListener('click', () => inspect(true, true));
  byId('close-checkout').addEventListener('click', () => {
    const button = byId(activeFormKind);
    closeForm();
    showOffer();
    button?.focus();
    status.textContent = 'Checkout closed. You can resume the same offer or check your payment.';
  });

  async function purchaseReceipt() {
    if (unlocked?.kind !== 'buy') throw new Error('Purchase unavailable');
    const order = await postToken(film, 'order', unlocked.token);
    if (order.status !== 'paid' || order.kind !== 'buy' || !order.receipt) throw new Error('Purchase unavailable');
    return order.receipt;
  }

  target.name = 'stream-file-' + newToken().slice(0, 16);
  download.target = target.name;
  async function downloadFile(url, button) {
    if (button.disabled) return;
    button.disabled = true;
    if (embedded) {
      button.parentElement.after(downloadHelp);
      downloadHelp.hidden = false;
    }
    try {
      const receipt = await purchaseReceipt();
      download.action = url;
      download.elements.receipt.value = receipt;
      if (!target.isConnected) ownership.append(target);
      HTMLFormElement.prototype.submit.call(download);
      status.textContent = 'Download requested.';
    } catch {
      status.textContent = 'Your download could not start. Check your connection and try again.';
    } finally {
      download.elements.receipt.value = '';
      button.disabled = false;
    }
  }
  download.querySelector('button').addEventListener('click', () => {
    downloadFile(download.dataset.path || '/film/' + encodeURIComponent(film) + '/download', download.querySelector('button'));
  });
  target.addEventListener('load', () => {
    if (target.contentDocument?.URL.startsWith(location.origin + '/film/')) {
      status.textContent = 'The file is unavailable. Please try the download again.';
    }
  });
  byId('copy-link').addEventListener('click', async () => {
    const field = byId('access-link');
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = 'Private access link copied.';
    } catch {
      field.focus();
      field.select();
      status.textContent = 'Copy the selected link and keep it somewhere private.';
    }
  });
  byId('restore-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await postToken(film, 'restore', byId('restore-email').value);
      byId('restore-feedback').textContent = 'If this email has access, we\'ll send you a private link. You can use it once within 15 minutes.';
    } catch { byId('restore-feedback').textContent = 'We couldn\'t request a link. Please try again.'; }
    finally { button.disabled = false; }
  });
  if (transfer) {
    open(transfer.kind);
  } else if (token) {
    showOffer();
    inspect(true, Boolean(returnId));
  }
  let pendingBookmark;
  let writingBookmark = false;
  async function savePosition(seconds, mediaPrefix = '/film/' + encodeURIComponent(film)) {
    if (!unlocked) return;
    pendingBookmark = {url:mediaPrefix + '/position', body:unlocked.token + ' ' + seconds};
    if (writingBookmark) return;
    writingBookmark = true;
    // Finish the older write first. Skipped titles only need the most recent bookmark.
    try {
      while (pendingBookmark) {
        const {url, body} = pendingBookmark;
        pendingBookmark = undefined;
        await fetch(url, {method:'POST', headers:{'Content-Type':'text/plain'}, body,
          credentials:'omit', referrerPolicy:'no-referrer', keepalive:true}).catch(() => {});
      }
    } finally {
      writingBookmark = false;
    }
  }

  return { showOffer, purchaseReceipt, downloadFile, checkAccess: () => inspect(true),
    async restoreAttempt(attempt) {
      if (!validToken(attempt)) throw new Error('Invalid link');
      token = attempt;
      await inspect(true, true);
    },
    savePosition
  };
}

// Keep old checkout bookmarks and outstanding hosted-session returns usable.
if (document.body.dataset.page === 'pay') {
  const film = location.pathname.split('/')[2];
  const token = location.hash.slice(1);
  if (/^[a-z0-9-]+$/.test(film)) location.replace('/embed/' + film + (validToken(token) ? '#attempt=' + token : ''));
}
if (document.body.dataset.page === 'return') {
  try {
    const old = JSON.parse(read('sessionStorage', 'stream:checkout-return'));
    if (typeof old?.film === 'string' && /^[a-z0-9-]+$/.test(old.film) && validToken(old.token)) {
      const link = document.querySelector('#return-film');
      link.href = '/embed/' + old.film + '#attempt=' + old.token;
      link.textContent = 'Return to film';
    }
  } catch { /* The screening room is the fallback for older, closed tabs. */ }
}
