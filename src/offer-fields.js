import { filmPrices, maxPreviewSeconds, savedPreviewSeconds, rentalHours, usdInput } from './prices.js';
import { escapeHtml } from './film-embed.js';

export const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;

export function rowActions(item) {
  return `<div class="row-actions" hidden>
    <button type="button" class="secondary" data-row-action="up" aria-label="Move ${item} up" title="Move ${item} up">↑</button>
    <button type="button" class="secondary" data-row-action="down" aria-label="Move ${item} down" title="Move ${item} down">↓</button>
    <button type="button" class="secondary" data-row-action="remove">Remove</button>
  </div>`;
}

export { formatDuration } from './film-embed.js';

export function programOfferSummary({ prices, rentalHours }) {
  const offers = [];
  if (prices.rent != null) offers.push(`Rent $${usdInput(prices.rent)} for ${rentalHours} ${rentalHours === 1 ? 'hour' : 'hours'}`);
  if (prices.buy != null) offers.push(`Buy for $${usdInput(prices.buy)} with ZIP download`);
  return offers.join(' · ') || 'No rental or download offered';
}

export function watermarkSetting(label, name, enabled = false) {
  return `<div class="watermark-setting"><label>${label}
    <select name="${name}">
      <option value="off"${enabled ? '' : ' selected'}>Off</option>
      <option value="on"${enabled ? ' selected' : ''}>On</option>
    </select>
  </label></div>`;
}

export function priceFields(film, program = false) {
  const prices = filmPrices(film.prices) ?? { rent: null, buy: null };
  const maxPreview = maxPreviewSeconds(film.duration);
  return `<fieldset class="price-fields"${program ? ' data-program' : ''}><legend>Prices and playback</legend>
    <div class="field-stack">
      <p class="hint">Leave a price blank to turn off that offer. Private screening links are always free.</p>
      <div class="price-grid">
        <label>Rental price (USD) <input type="number" name="rentPrice" min="0.50" max="999999.99" step="0.01" inputmode="decimal" value="${usdInput(prices.rent)}"></label>
        <label>Rental duration (hours) <input type="number" name="rentalHours" min="1" max="720" step="1" required value="${rentalHours(film.rentalHours)}"></label>
        <label>Purchase (USD) <input type="number" name="buyPrice" min="0.50" max="999999.99" step="0.01" inputmode="decimal" value="${usdInput(prices.buy)}"></label>
        <label>Free preview (seconds) <input type="number" name="previewSeconds" min="0" max="${maxPreview}" step="1" required value="${savedPreviewSeconds(film.previewSeconds, film.duration)}"></label>
      </div>
      ${watermarkSetting('Rental screener watermark', 'screenerWatermark', film.screenerWatermark === true)}
    </div>
  </fieldset>`;
}
