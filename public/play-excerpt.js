import { currency, displayOfferPrices, offerAmounts, rentalLength } from './offer-display.js';

const byId = id => document.getElementById(id);
const video = document.querySelector('video');
const preview = byId('play');
const stage = byId('start-video');
const offers = byId('purchase');
const payment = byId('payment');
const seeOffers = byId('example-offers');
const frame = window.frameElement;
const hours = Number(document.body.dataset.rentalHours);
const kinds = ['rent', 'buy'];
let selected;
let unlocked = false;
const confirm = byId('demo-confirm');
const originalPreview = video.getAttribute('src');

function showOffers() {
  document.body.setAttribute('data-interacting', '');
  seeOffers.hidden = true;
  offers.hidden = false;
  displayOfferPrices(kinds, false, false);
  byId('terms').textContent = 'Try a ' + hours + '-hour rental or buy a copy to download. Both are free in this demo.';
}

function playFilm() {
  if (frame) video.scrollIntoView({ block: 'nearest' });
  video.controls = true;
  stage.hidden = true;
  video.play().catch(() => { byId('status').textContent = 'Select Play to try again.'; });
}
video.controls = false;
stage.hidden = false;
stage.addEventListener('click', playFilm);
preview.addEventListener('click', playFilm);
video.addEventListener('play', () => { preview.hidden = true; byId('status').textContent = ''; });
video.addEventListener('ended', () => {
  preview.textContent = unlocked ? 'Replay the film' : 'Replay preview';
  preview.hidden = false;
  if (unlocked) return;
  byId('status').textContent = 'Preview complete.';
  showOffers();
});
seeOffers.addEventListener('click', event => {
  if (unlocked) {
    unlocked = false;
    video.src = originalPreview;
    video.controls = false;
    stage.hidden = false;
    preview.textContent = 'Play 10-second preview';
    preview.hidden = false;
    byId('ownership').hidden = true;
    byId('status').textContent = '';
  }
  showOffers();
  byId('rent').focus({ preventScroll: event.detail > 0 });
});
seeOffers.disabled = false;
byId('tip-percent').addEventListener('input', () => displayOfferPrices(kinds, false, false));
function closePayment() {
  document.body.classList.remove('paying');
  payment.hidden = true;
}

function finishOrder(kind) {
  closePayment();
  unlocked = true;
  offers.hidden = true;
  video.src = byId('example-download').href;
  if (frame) video.scrollIntoView({ block: 'nearest' });
  video.controls = true;
  stage.hidden = false;
  preview.textContent = 'Watch the full film';
  preview.hidden = false;
  seeOffers.textContent = 'Try the other option';
  seeOffers.hidden = false;
  byId('ownership').hidden = kind !== 'buy';
  byId('status').textContent = kind === 'buy'
    ? 'You can now watch or download the film.'
    : 'You can now watch the film. A real rental would last ' + rentalLength(hours) + '.';
  preview.focus({preventScroll: true});
}

function startCheckout(kind) {
  selected = kind;
  video.pause();
  const { price, tip, total } = offerAmounts(kind);
  const money = cents => currency.format(cents / 100);
  byId('order-terms').textContent = kind === 'rent' ? 'Example rental · ' + rentalLength(hours) : 'Example purchase · Watch and download';
  byId('order-price').textContent = money(total);
  byId('order-tip').hidden = false;
  byId('order-tip').textContent = 'Film ' + money(price) + ' + optional tip to Stream ' + money(tip) + '.';
  confirm.textContent = kind === 'rent' ? 'Try the rental' : 'Try the purchase';
  byId('status').textContent = '';
  payment.hidden = false;
  document.body.classList.add('paying');
  byId('checkout-heading').focus({preventScroll: true});
}

confirm.addEventListener('click', () => finishOrder(selected));
for (const kind of kinds) byId(kind).addEventListener('click', () => startCheckout(kind));
byId('close-checkout').addEventListener('click', () => {
  closePayment();
  byId(selected).focus({preventScroll: true});
});

// This first-party example can fit its host page as offers appear. Published
// embeds on other sites keep the filmmaker's chosen dimensions.
if (frame) {
  // Escape inside an iframe doesn't reach the outer dialog.
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.fullscreenElement) frame.closest('dialog')?.close();
  });
  const main = document.querySelector('main');
  let currentPanel;
  function fitPanel() {
    if (!frame.hasAttribute('src') || !document.body.hasAttribute('data-interacting')) return;
    const height = String(Math.ceil(main.getBoundingClientRect().height) + 2);
    if (frame.height !== height) frame.height = height;
    // On a small screen the next step can otherwise be below the dialog's fold.
    const panel = !payment.hidden ? payment : !offers.hidden ? offers : video;
    // Restoring the poster from checkout can take two layouts as its video resizes.
    if (panel === currentPanel && (panel !== offers || !video.paused)) return;
    currentPanel = panel;
    panel.scrollIntoView({ block: panel === offers ? 'end' : 'start' });
  }
  // Resizing the parent iframe during delivery can re-trigger this observer in WebKit.
  new ResizeObserver(() => requestAnimationFrame(fitPanel)).observe(main);
}
