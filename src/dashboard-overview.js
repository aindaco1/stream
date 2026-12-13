import { barChart } from './dashboard-chart.js';
import { escapeHtml as h } from './film-embed.js';
import { filmTabUrl } from './film-workspace.js';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const money = cents => currency.format(cents / 100);

function orderShares({ rentals, purchases }) {
  const total = rentals + purchases;
  if (!total) return '';
  const rentPercent = Math.round(100 * rentals / total);
  const share = (label, count, percent) => `<span>
    <progress aria-label="${label} as a share of orders" value="${count}" max="${total}"></progress>${percent}%</span>`;
  return share('Rentals', rentals, rentPercent) + share('Purchases', purchases, 100 - rentPercent);
}

export function overviewHeadline(stats, list) {
  return `<div class="overview-headline">
    ${list({ plays: 'Paid plays', averageWatch: 'Avg. watch time', watchSeconds: 'Total watch time' })}
    <div class="order-counts">
      ${list({ rentals: 'Rentals', purchases: 'Purchases' })}
      <div class="order-shares" data-overview-part="orders">${orderShares(stats)}</div>
    </div>
    <div class="overview-earnings">
      ${list({ netRevenue: 'Net Revenue', netPerOrder: 'Net per order' })}
      <p class="hint">Awaiting final Stripe fees</p>
    </div>
  </div>`;
}

function dailyChart(start, days, label = 'Daily revenue in UTC') {
  const day = i => date.format((start + i) * 86400000);
  const peak = Math.max(...days);
  const points = days.map((amount, i) => ({
    value: day(i) + ' · ' + money(amount),
    height: amount ? Math.max(1, Math.round(100 * amount / peak)) : 0
  }));
  return barChart({ label, points, selected:days.indexOf(peak), start:day(0), end:day(days.length - 1) });
}

export function platformHistory({ start, days }) {
  if (!days.length) return '';
  function series(key, name) {
    const amounts = Array(30).fill(0);
    for (const row of days) amounts[row.day - start] = row[key];
    return `<div class="revenue-series">
      <div class="section-head"><h3>${name} <span>Last 30 days · UTC</span></h3>
        <strong>${money(amounts.reduce((sum, n) => sum + n, 0))}</strong></div>
      ${dailyChart(start, amounts, 'Daily ' + name.toLowerCase() + ' in UTC')}
    </div>`;
  }
  return `<section class="recent-revenue">${series('income','Stream income')}${series('revenue','Gross sales')}</section>`;
}

export function revenueHistory(recent, items) {
  if (!recent?.rows.length) return '';
  const titles = new Map(items.map(item => [item.id, item.title || 'Untitled program']));
  const days = Array(30).fill(0);
  const totals = new Map();
  for (const { filmId, day, cents } of recent.rows) {
    // Match the lifetime report's library. A program earns the order once,
    // regardless of how many members the viewer plays.
    if (!titles.has(filmId)) continue;
    days[day - recent.start] += cents;
    totals.set(filmId, (totals.get(filmId) || 0) + cents);
  }
  const total = days.reduce((sum, cents) => sum + cents, 0);
  if (!total) return '';
  const top = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return `<section class="recent-revenue">
    <div class="revenue-series revenue-chart">
      <div class="section-head"><h3>Gross revenue <span>Last 30 days · UTC</span></h3><strong>${money(total)}</strong></div>
      ${dailyChart(recent.start, days)}
    </div>
    <div class="revenue-ranking">
      <h3>Top titles <span>By revenue · last 30 days</span></h3>
      <ol>${top.map(([id, cents]) => `<li>
        <a href="${h(filmTabUrl(id, 'analytics'))}" title="${h(titles.get(id))}">${h(titles.get(id))}</a>
        <progress aria-label="${h(titles.get(id))} share of revenue" value="${cents}" max="${total}"></progress>
        <strong>${money(cents)}</strong></li>`).join('')}</ol>
    </div>
  </section>`;
}
