import { workspacePage } from './workspace-page.js';
import { escapeHtml } from './film-embed.js';

const fields = [
  ['country','Country'],['state','State / region'],['orders','Paid orders'],['zeroTax','Zero-tax orders'],
  ['sales','Sales before tax (USD)'],['tax','Tax collected (USD)'],['refunds','Refunds'],
  ['refunded','Refunds including tax (USD)'],['review','Items to review']
];
const money = new Set(['sales','tax','refunded']);
const cells = row => fields.map(([key]) => money.has(key) ? (row[key]/100).toFixed(2) : row[key]);

export function monthlySalesCsv(rows, month) {
  const records = [['month',...fields.map(([,label]) => label)],...rows.map(row => [month,...cells(row)])];
  return records.map(record => record.join(',')).join('\r\n') + '\r\n';
}

export function monthlySalesPage(csrf, month, run, rows) {
  const href = '/setup/admin/monthly-sales?' + new URLSearchParams({month,run});
  const title = 'Monthly sales reconciliation';
  let body = '<p>Stripe is preparing the all-locations tax export.</p><p><a href="' + escapeHtml(href) + '">Check report status</a></p>';
  if (rows) {
    const totals = Object.fromEntries(fields.slice(2).map(([key]) => [key,rows.reduce((sum,row) => sum+row[key],0)]));
    const tr = row => '<tr>' + cells(row).map((v,i) => i ? '<td>' + escapeHtml(String(v)) + '</td>' :
      '<th scope="row">' + escapeHtml(v) + '</th>').join('') + '</tr>';
    body = rows.length ? `<div class="analytics-table" role="region" aria-label="Sales by buyer location" tabindex="0"><table>
      <thead><tr>${fields.map(([,label]) => '<th scope="col">' + label + '</th>').join('')}</tr></thead>
      <tbody>${rows.map(tr).join('')}</tbody><tfoot>${tr({country:'Total',state:'',...totals})}</tfoot></table></div>` :
      '<p>No paid Stream sales or successful refunds for this month.</p>';
    const references = [...new Set(rows.flatMap(row => row.references))];
    body += `<p>Sales include film receipts and tips before tax. Refunds include tax and use the month Stripe created the successful refund. Tax collected is shown before refunds.</p>
      ${totals.review ? '<p class="feedback error">Review the marked items against Stripe. A location is missing or a checkout total differs from the tax export.</p><ul>' + references.map(id => '<li><a href="https://dashboard.stripe.com/payments/' + encodeURIComponent(id) + '">' + escapeHtml(id) + '</a></li>').join('') + '</ul>' : ''}
      <p><a href="${escapeHtml(href)}&amp;format=csv">Download CSV</a></p>`;
  }
  return workspacePage(title,csrf,`<a href="/setup/admin">Platform analytics</a><h1>${title}</h1>
    <p>${escapeHtml(month)} · Mountain time · Stream marketplace orders</p>${body}`,{admin:true});
}
