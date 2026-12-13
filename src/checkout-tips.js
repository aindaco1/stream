import { calculatePlatformTip } from '@dustwave/worker-core/platform-tip';
import { isPrice } from './prices.js';

export const feeReviewAgeSeconds = 4 * 86400;

export function tipFor(filmAmount, percent) {
  if (!Number.isInteger(percent) || percent < 0 || percent > 15) return null;
  if (filmAmount === 0) return 0;
  if (!isPrice(filmAmount)) return null;
  const cents = calculatePlatformTip(filmAmount, percent);
  return isPrice(filmAmount + cents) ? cents : null;
}

export function orderTotal(order) {
  return order.amount + order.tipAmount;
}

// Direct-charge fees are itemized on the connected account's charge balance
// transaction. A delayed transaction or foreign settlement currency has no
// verified USD processing-fee figure yet.
export function processingFee(order, charge, total = orderTotal(order), applicationFee = order.tipAmount) {
  const tx = charge.balance_transaction;
  if (!tx || typeof tx === 'string' || tx.currency !== 'usd') return null;
  if (tx.object !== 'balance_transaction' || !/^txn_[a-zA-Z0-9]+$/.test(tx.id) ||
      !['charge','payment'].includes(tx.type) || tx.source !== charge.id || tx.amount !== total ||
      !Number.isSafeInteger(tx.fee) || tx.fee < 0 || tx.net !== tx.amount - tx.fee ||
      !['available','pending'].includes(tx.status)) throw new Error('The Stripe balance transaction did not match its charge.');
  if (!Array.isArray(tx.fee_details)) return null;
  let application = 0, processing = 0;
  for (const fee of tx.fee_details) {
    if (fee.currency !== 'usd' || !Number.isSafeInteger(fee.amount) || fee.amount < 0) return null;
    // Withholding on a platform charge may belong to Stream’s operator. Hold it for review
    // before allocating a fee to the filmmaker's transfer.
    if (order.taxPolicy === 'marketplace-v1' && fee.type === 'withheld_tax' && fee.amount) return null;
    if (fee.type === 'application_fee') application += fee.amount;
    else if (['stripe_fee','payment_method_passthrough_fee','tax','withheld_tax'].includes(fee.type) && !fee.application) processing += fee.amount;
    else return null;
  }
  return application === applicationFee && processing + application === tx.fee ? processing : null;
}

// The tip already includes its tax. The rest of the viewer's charge belongs to
// the film line. Round the film share once and leave the remainder on the tip.
export function filmTaxFeeShare(fee, charged, tip, coverTip = false) {
  if (![fee, charged, tip].every(n => Number.isSafeInteger(n) && n >= 0) ||
      charged === 0 || tip > charged || fee > charged) throw new RangeError('Invalid tax fee allocation.');
  if (coverTip) return filmShare(fee, charged, tip, standardTaxFee, 0);
  const denominator = BigInt(charged);
  return Number((2n * BigInt(fee) * BigInt(charged - tip) + denominator) / (2n * denominator));
}

// Work in cents. Compare two rounded charges, since rounding the tip alone
// can leave the filmmaker a cent short. The fixed card fee is paid only once.
export const standardCardFee = total => Math.round(total * 29 / 1000) + 30;
export const standardTaxFee = total => Math.round(total * 5 / 1000);

function filmShare(fee, charged, tip, standard, fixed) {
  if (!tip) return fee;
  if (fee === standard(charged)) return standard(charged - tip);
  // With custom pricing we only know the combined fee. Allocate the variable
  // portion by value and let Stream absorb any fractional cent.
  const variable = Math.max(0, fee - fixed);
  return fee - Number((BigInt(variable) * BigInt(tip) + BigInt(charged - 1)) / BigInt(charged));
}

export function tipCardFee(order, charged, fee) {
  if (order.tipCardFeeCents == null) return null; // Preserve earlier checkout terms.
  fee ??= standardCardFee(charged);
  return fee - filmShare(fee, charged, order.tipAmount, standardCardFee, 30);
}
