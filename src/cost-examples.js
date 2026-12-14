import { standardCardFee, standardTaxFee, tipFor } from './checkout-tips.js';
import { examplePrices } from './example-checkout.js';
import { exampleReadsPerMinute, requestCostCents, requestRates, uploadWrites } from './r2-requests.js';
import { storageEstimate, storageRates } from './storage-billing.js';

const dollars = cents => '$' + (cents / 100).toFixed(2);
const priceLabel = cents => cents % 100 ? dollars(cents) : '$' + cents / 100;
const salesTaxPercent = 8;

// Illustrative domestic card checkout. The tip already includes any tax on it.
export function exampleSale(price, percent = 0) {
  const tip = tipFor(price, percent);
  const tax = Math.round(price * salesTaxPercent / 100);
  const tipTax = Math.round(tip * salesTaxPercent / (100 + salesTaxPercent));
  const charged = price + tax + tip;
  const processing = standardCardFee(charged - tip);
  const taxFee = standardTaxFee(charged - tip);
  return { price, tip, tax, tipTax, charged, processing, taxFee, net: price - processing - taxFee };
}

function priceRing({price, net, taxFee}, label) {
  return `<div class="rental-ring">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="44"/>
      <circle cx="50" cy="50" r="44" pathLength="${price}" stroke-dasharray="${net} ${price - net}"/>
      <circle cx="50" cy="50" r="44" pathLength="${price}" stroke-dasharray="${taxFee} ${price - taxFee}" stroke-dashoffset="${taxFee}"/>
    </svg>
    <strong>${priceLabel(price)}</strong> ${label}
  </div>`;
}

export function rentalExample() {
  const sale = exampleSale(examplePrices.rent);
  return `<div class="home-split">
    ${priceRing(sale, 'rental')}
    <dl>
      <div><dt>You</dt><dd>${dollars(sale.net)}</dd></div>
      <div><dt>Card processing</dt><dd>${dollars(sale.processing)}</dd></div>
      <div><dt>Tax calculation</dt><dd>${dollars(sale.taxFee)}</dd></div>
      <div><dt>Stream</dt><dd>$0.00</dd></div>
    </dl>
  </div>
  <small>U.S. card estimate · No tip<br>${dollars(sale.charged)} at checkout with ${salesTaxPercent}% sales tax</small>`;
}

export function checkoutExample() {
  const sale = exampleSale(examplePrices.rent);
  const tipped = exampleSale(sale.price, 10);
  return `<figure class="faq-example faq-receipt">
    <figcaption>${priceLabel(sale.price)} for a rental · ${salesTaxPercent}% sales tax</figcaption>
    <dl>
      <div><dt>Film</dt><dd>${dollars(sale.price)}</dd></div>
      <div><dt>Sales tax</dt><dd>${sale.tax}¢</dd></div>
      <div><dt>Without a tip</dt><dd>${dollars(sale.charged)}</dd></div>
      <div><dt>With a ${tipped.tip}¢ tip</dt><dd>${dollars(tipped.charged)}</dd></div>
    </dl>
    <p>Any tax on the tip is already included in the tip.</p>
  </figure>`;
}

function comparison(price) {
  const sale = exampleSale(price);
  const tipped = exampleSale(price, 10);
  const row = (label, key) => `<tr><th scope="row">${label}</th><td>${dollars(sale[key])}</td><td>${dollars(tipped[key])}</td></tr>`;
  return `<input type="radio" name="example-price" id="price-${price}" ${price === examplePrices.rent ? 'checked' : ''}>
    <label for="price-${price}">${priceLabel(price)}</label>
    <div class="price-comparison">
      ${priceRing(sale, 'No tip')}
      <table aria-label="Estimated breakdown for a ${priceLabel(price)} sale">
        <thead><tr><th scope="col">${priceLabel(price)} sale</th><th scope="col">No tip</th><th scope="col">10% tip</th></tr></thead>
        <tbody>
          ${row('You keep', 'net')}
          ${row('Your card fees', 'processing')}
          ${row('Your tax calculation fees', 'taxFee')}
          <tr><th scope="row">Stream’s cut</th><td>$0.00</td><td>$0.00</td></tr>
        </tbody>
        <tfoot>
          ${row('Sales tax', 'tax')}
          ${row('Platform tip', 'tip')}
          ${row('Viewer pays', 'charged')}
        </tfoot>
      </table>
    </div>`;
}

export function priceExamples() {
  return `<fieldset class="price-examples">
    <legend>Choose a rental or purchase price</legend>
    <div class="price-options">${[99, 200, examplePrices.rent, examplePrices.buy, 2500].map(comparison).join('')}</div>
    <p class="hint">Estimates for a U.S. card with ${salesTaxPercent}% sales tax and Stripe Tax Basic.</p>
  </fieldset>`;
}

const start = '2027-01-01';
const january = Date.parse(start);
export const standardRate = storageRates(start, january)[0];

// The dark portion is included. The accent shows usage above the allowance.
function usageBar(used, included, peak) {
  return `<svg class="usage-bar" viewBox="0 0 ${peak} 8" preserveAspectRatio="none" aria-hidden="true">
    <rect width="${used}" height="8"/><rect width="${Math.min(used, included)}" height="8"/>
  </svg>`;
}

export function storageExamples() {
  const sizes = [10, 20, 50, 150, 250];
  return `<figure class="storage-examples">
    <figcaption>A full month of R2 Standard storage at the 2027 rate</figcaption>
    <dl>${sizes.map(gb => {
      const cost = storageEstimate({bytes:gb * 1e9, started:start}, 0, january);
      return `<div><dt>${gb} GB</dt><dd>
        ${usageBar(gb, 10, sizes.at(-1))}${cost}</dd></div>`;
    }).join('')}</dl>
    <p class="hint">Includes the first 10 GB free. Requests are billed separately.</p>
  </figure>`;
}

const counts = new Intl.NumberFormat('en-US');
const views = [1000, 10000, 25000, 50000, 100000, 200000];

function playbackExamples(minutes) {
  const { reads } = requestRates;
  const perView = minutes * exampleReadsPerMinute;
  const included = Math.floor(reads.included / perView);
  return `<input type="radio" name="watch-minutes" id="watch-${minutes}" ${minutes === 15 ? 'checked' : ''}>
    <label for="watch-${minutes}">${minutes} min</label>
    <div class="request-comparison">
      <p>About <strong>${counts.format(included)} views</strong> fit in the monthly read allowance.</p>
      <table aria-label="Estimated monthly read costs at ${minutes} minutes watched per view">
        <thead><tr><th scope="col">Views</th><th scope="col">Reads</th><th scope="col">Read cost</th></tr></thead>
        <tbody>${views.map(n => {
          const total = perView * n;
          return `<tr><th scope="row">${counts.format(n)}</th>
            <td><span>${usageBar(total, reads.included, views.at(-1) * perView)}${counts.format(total)}</span></td>
            <td>${dollars(requestCostCents(total, reads))}</td></tr>`;
        }).join('')}</tbody>
      </table>
      <div class="request-legend"><span>Included reads</span><span>Extra reads</span></div>
    </div>`;
}

export function requestExamples() {
  const {reads, writes} = requestRates;
  const upload = uploadWrites(1e9);
  return `<fieldset class="price-examples">
    <legend>Average time watched per view</legend>
    <div class="price-options">${[5, 15, 45, 90].map(playbackExamples).join('')}</div>
    <p class="upload-example">1 GB upload · ${upload} writes <strong>${dollars(requestCostCents(upload, writes))}</strong></p>
    <p class="hint">This example counts the upload once. It assumes ${exampleReadsPerMinute} reads per minute and no other activity on your account. The file format, how often viewers skip ahead and what’s already cached can change the count. Storage costs are separate.</p>
  </fieldset>
  <dl class="request-examples">
    <div><dt>Reads</dt><dd>${reads.included / 1e6} million Class B requests free each month, then ${dollars(reads.cents)} per million.</dd></div>
    <div><dt>Writes</dt><dd>${writes.included / 1e6} million Class A requests free each month, then ${dollars(writes.cents)} per million.</dd></div>
  </dl>
  <p>Cloudflare combines usage across your account and rounds extra reads and writes up separately to the next million.</p>`;
}
