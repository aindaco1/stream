import { parse } from 'csv-parse/sync';
import { reportingInterval, reportingMonth } from './nm-tax-report.js';
import { downloadReport, getStripeRecord, listStripeRecords, requestStripeReport } from './stripe-live-operations.js';

const reportType = 'tax.itemized_export.1';
const timezone = 'America/Denver';
const columns = ['id','payment_intent_id','transaction_type','line_item_id','total','tax_amount','currency',
  'destination_resolved_address_country','destination_resolved_address_state'];

export function closedSalesMonth(month) {
  const interval = reportingInterval(month);
  if (month >= reportingMonth()) throw Error('Choose a completed sales month.');
  return interval;
}

export async function startMonthlySales(key, month, fetchImpl = fetch) {
  const interval = closedSalesMonth(month);
  const run = await requestStripeReport(key,reportType,interval,timezone,columns,
    'stream-monthly-sales-v1-' + month + '-' + Math.floor(Date.now()/3600000),fetchImpl);
  if (!/^frr_[A-Za-z0-9]+$/.test(run.id)) throw Error('Stripe could not start the sales report.');
  return run.id;
}

function cents(value) {
  if (!/^\d+(\.\d{1,2}0*)?$/.test(value)) throw Error('Invalid USD amount in the Stripe Tax report.');
  const [whole, decimal = ''] = value.split('.');
  const amount = Number(whole)*100 + Number(decimal.padEnd(2,'0').slice(0,2));
  if (!Number.isSafeInteger(amount)) throw Error('Amount exceeds the supported reporting range.');
  return amount;
}

const missingLocation = row => row.country === 'Unknown' || (row.country === 'US' && !row.state);

function destination(row) {
  const country = row.destination_resolved_address_country?.trim().toUpperCase();
  const state = row.destination_resolved_address_state?.trim().toUpperCase();
  return { country:/^[A-Z]{2}$/.test(country) ? country : 'Unknown',
    state:/^[A-Z0-9][A-Z0-9 -]{0,60}$/.test(state || '') ? state : '' };
}

export function reconcileMonthlySales(orders, refunds, csv, {start,end}) {
  const byCharge = new Map(orders.map(order => [order.chargeId,order]));
  const byPayment = new Map(orders.flatMap(order => [[order.intentId,order],[order.sessionId,order]]));
  const byRefund = new Map(refunds.map(refund => [refund.id,byCharge.get(refund.charge)]));
  const receipts = new Map(), refundLocations = new Map();
  const records = parse(csv,{bom:true,skip_empty_lines:true,columns(header) {
    if (!columns.every(key => header.includes(key)) || new Set(header).size !== header.length)
      throw Error('Stripe returned an incomplete tax export.');
    return header;
  }});
  for (const row of records) {
    if (row.transaction_type === 'reversal') {
      const original = byRefund.get(row.id) ?? byPayment.get(row.payment_intent_id);
      if (original) refundLocations.set(original,destination(row));
      continue;
    }
    const order = byPayment.get(row.id) || byPayment.get(row.payment_intent_id);
    if (!order || order.manual || row.transaction_type !== 'transaction') continue;
    if (row.currency.toLowerCase() !== 'usd' || !row.line_item_id) throw Error('Unexpected Stream tax transaction.');
    const location = destination(row);
    let receipt = receipts.get(order);
    if (!receipt) receipts.set(order,receipt = {...location,lines:new Map(),tax:0});
    const total = cents(row.total);
    if (receipt.country !== location.country || receipt.state !== location.state ||
        (receipt.lines.has(row.line_item_id) && receipt.lines.get(row.line_item_id) !== total))
      throw Error('Stripe returned conflicting rows for a Stream checkout.');
    // Several taxing districts can share a line total. Each owns its own tax amount.
    receipt.lines.set(row.line_item_id,total);
    receipt.tax += cents(row.tax_amount);
  }

  const groups = new Map();
  function group(order, location) {
    const {country,state} = order.manual ? {country:'US',state:'NM'} : location ?? {country:'Unknown',state:''};
    const id = country + '/' + state;
    if (!groups.has(id)) groups.set(id,{country,state,orders:0,zeroTax:0,sales:0,tax:0,refunds:0,refunded:0,references:[]});
    return groups.get(id);
  }
  for (const order of orders) {
    if (order.paidAt < start || order.paidAt >= end) continue;
    const receipt = receipts.get(order);
    const row = group(order,receipt);
    if (![order.chargedTotalCents,order.taxCents].every(n => Number.isSafeInteger(n) && n >= 0) || order.taxCents > order.chargedTotalCents)
      throw Error('Review the incomplete amounts on a paid Stream order.');
    row.orders++;
    row.zeroTax += Number(order.taxCents === 0);
    row.sales += order.chargedTotalCents - order.taxCents;
    row.tax += order.taxCents;
    if (!order.manual && (!receipt || missingLocation(row) ||
        receipt.tax !== order.taxCents || [...receipt.lines.values()].reduce((sum,n) => sum+n,0) !== order.chargedTotalCents)) {
      row.references.push(order.intentId);
    }
  }
  for (const refund of refunds) {
    const order = byCharge.get(refund.charge);
    if (!order) continue;
    if (refund.currency !== 'usd' || !Number.isSafeInteger(refund.amount) || refund.amount <= 0)
      throw Error('Invalid Stream refund in the reporting period.');
    const row = group(order,refundLocations.get(order) ?? receipts.get(order));
    row.refunds++;
    row.refunded += refund.amount;
    if (missingLocation(row)) {
      row.references.push(order.intentId);
    }
  }
  return [...groups.values()].map(row => ({...row,review:row.references.length})).sort((a,b) => a.country.localeCompare(b.country) || a.state.localeCompare(b.state));
}

export async function monthlySales(store, key, platform, month, id, fetchImpl = fetch) {
  const interval = closedSalesMonth(month);
  if (!/^frr_[A-Za-z0-9]+$/.test(id)) throw Error('Invalid sales report reference.');
  const run = await getStripeRecord(key,'reporting/report_runs/' + id,fetchImpl);
  const p = run.parameters;
  if (run.id !== id || !run.livemode || run.report_type !== reportType || p?.interval_start !== interval.start ||
      p.interval_end !== interval.end || p.timezone !== timezone ||
      Object.entries(p).some(([name,value]) => value != null && !['interval_start','interval_end','timezone','columns'].includes(name)))
    throw Error('Choose the all-locations report generated for this month.');
  if (run.status === 'pending') return null;
  if (run.status !== 'succeeded') throw Error('Stripe could not finish the report. Start it again from Platform analytics.');
  const query = new URLSearchParams({'created[gte]':interval.start,'created[lt]':interval.end});
  const [csv, listed] = await Promise.all([downloadReport(key,run.result?.id,fetchImpl),listStripeRecords(key,'refunds?' + query,fetchImpl)]);
  const refunds = listed.filter(row => row.status === 'succeeded');
  const orders = store.monthlySalesOrders(platform,interval.start,interval.end,refunds.map(row => row.charge));
  return reconcileMonthlySales(orders,refunds,csv,interval);
}
