import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { escapeHtml as h } from './film-embed.js';
import { requestCostCents, requestRates } from './r2-requests.js';
import { hidden } from './offer-fields.js';

const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const date = value => new Date(value).toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' });
const decGB = 1e9;
const paymentNames = {
  present: 'Primary payment method on file',
  missing: 'Add a primary payment method',
  expired: 'Update the expired primary card',
  unknown: 'Billing unverified'
};

export function storageRates(start, time = Date.now()) {
  if (time < Date.UTC(2027, 0, 1)) return [0.015];
  if (time >= Date.UTC(2027, 2, 15)) return [0.0185];
  if (!Number.isFinite(Date.parse(start))) return [0.015, 0.0185];
  return [Date.parse(start) < Date.UTC(2027, 0, 1) ? 0.015 : 0.0185];
}

export function storageEstimate(report, addedBytes = 0, now = Date.now()) {
  if (report?.custom || report?.storageClass === 'InfrequentAccess') return 'See your Cloudflare rate';
  const rates = storageRates(report?.started, now);
  const known = Number.isFinite(report?.bytes);
  const gb = ((known ? report.bytes : 0) + addedBytes) / decGB;
  const low = Math.max(0, Math.ceil(gb) - 10) * rates[0];
  const high = Math.max(0, Math.ceil(gb) - (known ? 10 : 0)) * rates.at(-1);
  if (!known && !addedBytes) return 'Account usage unavailable';
  return usd.format(low) === usd.format(high) ? usd.format(low) : usd.format(low) + '–' + usd.format(high);
}

export function billingForBucket(store, owner, bucket) {
  const report = store.providerData(owner, 'cf-report', bucket.accountId);
  if (
    !report ||
    (report.bucket === bucket.bucket && report.jurisdiction === (bucket.jurisdiction || 'default'))
  )
    return report;
  return { ...report, storageClass: null, bucketBytes: null };
}

// Accrued GB-month already includes the daily peaks reported by the provider.
export function periodEstimate(report, addedBytes = 0, now = Date.now()) {
  if (report?.custom || report?.storageClass === 'InfrequentAccess') return null;
  const start = Date.parse(report?.period),
    end = Date.parse(report?.periodEnd),
    through = Date.parse(report?.through);
  if (
    !(start < through && through <= end && start <= now && now < end) ||
    ![report?.bytes, report?.storageUsed, report?.classA, report?.classB].every(Number.isFinite)
  )
    return null;
  const remaining = Math.max(0, end - through) / (end - start);
  const addedFraction = Math.max(0, end - now) / (end - start);
  const projectedGB =
    report.storageUsed + (remaining * report.bytes) / decGB + (addedFraction * addedBytes) / decGB;
  const multiplier = (end - start) / (through - start);
  const requests = (requestCostCents(report.classA * multiplier, requestRates.writes)
    + requestCostCents(report.classB * multiplier, requestRates.reads)) / 100;
  // A published price change within this period makes a range more honest than a single rate.
  const rates = [...storageRates(report.started, start), ...storageRates(report.started, end - 1)];
  const subtotal = (rate) => usd.format(Math.max(0, Math.ceil(projectedGB) - 10) * rate + requests);
  const low = subtotal(Math.min(...rates)),
    high = subtotal(Math.max(...rates));
  return low === high ? low : low + '–' + high;
}

function cardExpired(date, now) {
  if (!date) return false;
  const iso = /^(\d{4})-(\d\d)/.exec(date);
  const us = /^(\d{1,2})\/(\d{2}|\d{4})$/.exec(date);
  if (!iso && !us) return false;
  const year = iso ? +iso[1] : Number(us[2]) + (us[2].length === 2 ? 2000 : 0);
  return Date.UTC(year, Number(iso ? iso[2] : us[1]), 1) <= now;
}

// Cloudflare's OAuth scope catalog covers usage, but not Billing Read. A
// separate, optional billing credential must never be used for bucket access
// when a filmmaker has authorized usage through OAuth.
export async function cloudflareReport(bucket, token, fetchImpl = fetch, now = Date.now(), usageToken = token) {
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + bucket.accountId;
  const signal = AbortSignal.timeout(10000);
  async function query(credential, path, pages = false, headers = {}) {
    if (!credential) return null;
    try {
      let result = [];
      for (let page = 1; page <= 100; page++) {
        const url = new URL(base + path);
        if (pages) url.searchParams.set('page', page);
        const response = await fetchImpl(url, {
          redirect: 'manual',
          headers: { Authorization: 'Bearer ' + credential, ...headers },
          signal
        });
        if (!response.ok) {
          await response.body?.cancel();
          return null;
        }
        const data = await readBoundedJson(response, 4 * 1024 * 1024);
        if (data.success !== true) return null;
        if (!pages) return data.result;
        if (!Array.isArray(data.result)) return null;
        result = result.concat(data.result);
        if (
          !data.result_info ||
          page >=
            (data.result_info?.total_pages ??
              Math.ceil(
                (data.result_info?.total_count ?? result.length) / (data.result_info?.per_page || 20)
              ))
        )
          return result;
      }
    } catch {
      /* Read permissions and provider availability vary independently. */
    }
    return null;
  }
  async function bucketUsage() {
    const query = `query BucketStorage($account:string!,$bucket:string!,$start:Time!,$end:Time!) {
      viewer { accounts(filter:{accountTag:$account}) { r2StorageAdaptiveGroups(limit:1,
        filter:{bucketName:$bucket,datetime_geq:$start,datetime_leq:$end},orderBy:[datetime_DESC]) {
        max {payloadSize metadataSize} dimensions {datetime}
      } } }
    }`;
    const prefix = bucket.jurisdiction && bucket.jurisdiction !== 'default' ? bucket.jurisdiction + '_' : '';
    const variables = {
      account: bucket.accountId,
      bucket: prefix + bucket.bucket,
      start: new Date(now - 86400000).toISOString(),
      end: new Date(now).toISOString()
    };
    try {
      const response = await fetchImpl('https://api.cloudflare.com/client/v4/graphql', {
        method: 'POST',
        redirect: 'manual',
        headers: { Authorization: 'Bearer ' + usageToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const data = await readBoundedJson(response, 32768);
      const groups = data.data?.viewer?.accounts?.[0]?.r2StorageAdaptiveGroups;
      if (data.errors?.length || !Array.isArray(groups)) return null;
      const latest = groups[0]?.max;
      return { bytes: Number.isFinite(latest?.payloadSize) ? latest.payloadSize + (latest.metadataSize || 0) : null };
    } catch {
      return null;
    }
  }
  const [methods, subs, storage, charges, details, usage] = await Promise.all([
    query(token, '/payment-methods', true),
    query(token, '/subscriptions', true),
    query(usageToken, '/r2/metrics'),
    query(token, '/billable-usage'),
    query(usageToken, '/r2/buckets/' + encodeURIComponent(bucket.bucket), false, {
      'cf-r2-jurisdiction': bucket.jurisdiction || 'default'
    }),
    bucketUsage()
  ]);
  const primary = methods?.find((m) => m.default === true);
  const subscription = subs?.find(
    (s) =>
      /\br2\b/i.test(JSON.stringify(s.rate_plan || {}).replace(/_/g, ' ')) &&
      !/cancel|expired/i.test(s.state || '')
  );
  const lines = Array.isArray(charges)
    ? charges.filter(
        (r) => /\bR2\b/i.test(r.ServiceFamilyName + ' ' + r.ServiceName) && r.BillingCurrency === 'USD'
      )
    : [];
  const used = (pattern, unit) => {
    const matching = lines.filter(
      (r) =>
        pattern.test(r.ServiceName + ' ' + r.ChargeDescription) &&
        !/infrequent/i.test(r.ServiceName + ' ' + r.ChargeDescription)
    );
    if (
      !matching.length ||
      matching.some((r) => !Number.isFinite(r.ConsumedQuantity) || !unit.test(r.ConsumedUnit))
    )
      return null;
    return matching.reduce((sum, r) => sum + r.ConsumedQuantity, 0);
  };
  const pay = !methods
    ? 'unknown'
    : !primary
      ? 'missing'
      : cardExpired(primary.expiration_date, now)
        ? 'expired'
        : 'present';
  const standard = storage?.standard;
  const parts = [standard?.published, standard?.uploaded].filter(Boolean);
  const bytes =
    parts.length && parts.every((x) => Number.isFinite(x.payloadSize))
      ? parts.reduce((n, x) => n + x.payloadSize + (x.metadataSize ?? 0), 0)
      : null;
  const name = subscription?.rate_plan?.public_name || subscription?.rate_plan?.id || null;
  const period = lines[0]?.BillingPeriodStart || subscription?.current_period_start || null;
  const ends = lines.map((r) => Date.parse(r.ChargePeriodEnd)).filter(Number.isFinite);
  return {
    bucket: bucket.bucket,
    jurisdiction: bucket.jurisdiction || 'default',
    payment: pay,
    checked: now,
    subscription: name,
    started:
      subscription?.initial_period_start || subscription?.created_date || subscription?.created_on || null,
    custom: subscription?.rate_plan?.is_contract === true || /contract|enterprise/i.test(name || ''),
    storageClass: details?.storage_class ?? null,
    bytes,
    bucketBytes: usage?.bytes ?? null,
    analyticsAccess: Boolean(usage),
    metadataAccess: Boolean(storage?.standard || storage?.infrequentAccess),
    usageAccess: Boolean(usage || details?.name === bucket.bucket || details?.storage_class || storage?.standard || storage?.infrequentAccess),
    billingAccess: [methods, subs, charges].some(Array.isArray),
    period,
    periodEnd: subscription?.current_period_end || null,
    through: ends.length ? new Date(Math.min(now, Math.max(...ends))).toISOString() : null,
    storageUsed: used(/storage/i, /^gb[ -]?months?$/i),
    classA: used(/class[ _-]*a\b/i, /^(count|operations?|requests?)$/i),
    classB: used(/class[ _-]*b\b/i, /^(count|operations?|requests?)$/i),
    cost:
      lines.length && lines.every((r) => Number.isFinite(r.BilledCost))
        ? lines.reduce((sum, r) => sum + r.BilledCost, 0)
        : null
  };
}

const reportingMessages = {
  cancelled: 'You cancelled the connection. Your storage settings are unchanged.',
  expired: 'This approval link is no longer valid. Start again from Storage.',
  unavailable: 'Cloudflare reporting is unavailable. Try again later. Your storage connection is unchanged.',
  account: 'Stream couldn\'t read usage for this bucket. Choose the Cloudflare account that owns it and approve read access.',
  renew: 'Stream couldn\'t refresh usage. Try again or reconnect with Cloudflare.',
  invalid: 'Stream couldn\'t verify billing access. Check the account and Billing Read permission, then try again.',
  incomplete: 'This token has fewer permissions than your current one. Check the permissions below. Your current connection still works.',
  busy: 'A reporting check is already in progress. Reload Storage in a moment.',
  revoke: 'Reporting is off in Stream. Remove Stream from your authorized apps in Cloudflare to finish disconnecting.'
};

const reportingGuide = '/setup/settings?reporting=token#reporting';

function reportingTokenGuide(r2, oauth, csrf) {
  // Account token templates take short keys. Never substitute workers_r2
  // (which permits reading object content) for the narrower metadata permission.
  const permissions = oauth ? ['billing'] : ['billing', 'account_analytics'];
  const groups = permissions.map(key => ({ key, type: 'read' }));
  const template = 'https://dash.cloudflare.com/?to=/:account/api-tokens&name=Stream%20reporting&permissionGroupKeys=' +
    encodeURIComponent(JSON.stringify(groups));
  const skip = ['setup', 'billing'].includes(r2.reportingStep);
  return `<div class="reporting-guide section-stack">
    <header class="section-heading"><h4>${oauth ? 'Add billing details' : 'Set up automatic reporting'}</h4>
      <p>${oauth ? 'Storage usage is connected. To see payment status, allowances and charges, add a read-only token.' :
        'See storage usage, payment status and estimated costs. Stream checks Cloudflare every six hours.'}</p></header>
    <ol>
      <li><a href="${h(template)}" target="_blank" rel="noopener noreferrer">Create a reporting token in Cloudflare</a>.
        Choose the account that owns <strong>${h(r2.bucket)}</strong> <span class="hint">(ID ${h(r2.accountId)})</span>.</li>
      <li>Check the prefilled <strong>Billing Read</strong>${oauth ? ' permission.' :
        ' and <strong>Account Analytics Read</strong> permissions. Add <strong>Workers R2 Storage Metadata Read</strong> for account storage totals.'}</li>
      <li>Choose <strong>Continue to summary</strong>, then <strong>Create Token</strong>. Copy the token value and paste it here once.</li>
    </ol>
    <form method="post" action="/setup/r2/billing">
      ${hidden('csrf', csrf)}${hidden('account', r2.accountId)}
      <label>Reporting token<input type="password" name="token" autocomplete="off" minlength="8" maxlength="256" required aria-describedby="reporting-help"></label>
      <p id="reporting-help" class="hint">We check this token and encrypt it before saving it. Your R2 upload key is separate.</p>
      <div class="film-actions"><button name="action" value="refresh">Verify and connect</button>
        <a href="/setup/settings#storage">${skip ? 'Skip for now' : 'Cancel'}</a></div>
    </form>
  </div>`;
}

function reportingControls(r2, report, csrf) {
  const step = r2.reportingStep;
  const oauth = report?.oauth;
  const feedback = Object.hasOwn(reportingMessages, step)
    ? `<p class="feedback" role="status">${reportingMessages[step]}</p>` : '';
  const fields = hidden('csrf', csrf) + hidden('account', r2.accountId);
  const form = inner => `<form method="post" action="/setup/r2/billing">${fields}${inner}</form>`;
  const setup = step === 'setup' && !report;
  if (['token','invalid','incomplete'].includes(step) || (step === 'billing' && oauth && !report.billingAccess) ||
      (setup && !r2.reportingAvailable)) {
    return feedback + reportingTokenGuide(r2, oauth, csrf);
  }
  if (!report) {
    const skip = setup ? '<a href="/setup/settings#storage">Skip for now</a>' : '';
    return `${feedback}<div class="section-stack"><header class="section-heading"><h4>Automatic reporting</h4>
      <p>See how much storage you use and what it might cost. Stream checks Cloudflare every six hours. You can disconnect at any time.</p></header>
      ${r2.reportingAvailable ? `<p>Approve read-only storage and analytics access for <strong>${h(r2.bucket)}</strong> in Cloudflare. You can add billing details in the next step.</p>
        ${form(`<div class="film-actions"><button name="action" value="connect">Connect with Cloudflare</button>${skip}</div>`)}
        <p class="hint">Already have a reporting token? <a href="${reportingGuide}">Use a token instead</a></p>` :
        `<a class="primary-link" href="${reportingGuide}">Set up reporting</a>`}
    </div>`;
  }
  const checked = report.checked && new Date(report.checked).toLocaleString('en-US', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC'
  });
  const missing = [];
  if (!oauth && report.metadataAccess === false) missing.push('Workers R2 Storage Metadata Read');
  if (!oauth && report.analyticsAccess === false) missing.push('Account Analytics Read');
  const connect = r2.reportingAvailable && (missing.length || r2.reportingFailed || ['renew', 'account', 'unavailable'].includes(step));
  const billing = report.billingAccess !== false;
  return `${feedback}<section class="reporting-settings section-stack">
    ${r2.reportingFailed ? '<p class="feedback" role="status">We couldn\'t get an update. This is the last report we received. We\'ll try again in an hour.</p>' : ''}
    ${!billing ? '<p class="hint">Add billing details to see payment status, allowances and charges.</p>' :
      missing.length ? `<p class="hint">Some usage data is unavailable. Check ${missing.join(' and ')} in Cloudflare.</p>` : ''}
    <div class="section-head"><header class="section-heading"><h3>Automatic reporting</h3>
      <p>Every 6 hours${checked ? `<span class="last-check">Last checked ${checked} UTC</span>` : ''}</p></header>
      ${form(`<div class="film-actions">
        <button name="action" value="refresh">${billing ? 'Refresh report' : 'Check usage'}</button>
        ${connect ? `<button class="secondary" name="action" value="connect">${oauth ? 'Reconnect with Cloudflare' : 'Connect with Cloudflare'}</button>` : ''}
        <a class="primary-link secondary" href="${reportingGuide}">${billing ? 'Replace reporting token' : 'Add billing details'}</a>
        <button class="disconnect-report" name="action" value="disconnect">Disconnect reporting</button>
      </div>`)}
    </div>
  </section>`;
}

export function storageSize(bytes) {
  return Number.isFinite(bytes) ? fmt.format(bytes / decGB) + ' GB' : 'Unavailable';
}

function accountUsage(report) {
  const meters = [
    { name: 'Storage this period', shortName: 'Storage', used: report.storageUsed, limit: 10, unit: 'GB-month', hint: 'Keeping 10 GB for a full month uses 10 GB-month. Keeping it for half the month uses 5 GB-month.' },
    { name: 'Class A requests', used: report.classA, limit: requestRates.writes.included, unit: 'requests', hint: 'Uploading a film or listing the files in a bucket uses Class A requests.' },
    { name: 'Class B requests', used: report.classB, limit: requestRates.reads.included, unit: 'requests', hint: 'Watching a film can take several reads. Each read counts as a Class B request.' }
  ];
  function meter({ name, used, limit, unit, hint }) {
    const label = `<strong data-field-help="${h(hint)}">${name}</strong>`;
    if (!Number.isFinite(used)) return `<div class="usage-line">${label}<span class="hint">Unavailable</span></div>`;
    const ratio = used / limit;
    const pct = Math.min(ratio < 1 ? 99 : Infinity, Math.round(100 * ratio));
    return `<div class="usage-line">${label}
      <span class="hint">${fmt.format(used)} / ${fmt.format(limit)}${unit === 'requests' ? '' : ' ' + unit}</span>
      <b>${fmt.format(pct)}%</b>
      <progress aria-label="${name}" aria-valuetext="${fmt.format(used)} of ${fmt.format(limit)} ${unit} (${fmt.format(pct)}%)"
        max="${limit}" value="${Math.min(used, limit)}"></progress></div>`;
  }
  function warning(items, text) {
    if (!items.length) return '';
    const names = new Intl.ListFormat('en-US').format(items.map(item => item.shortName || item.name));
    return `<p class="allowance-note">${text} · ${names}</p>`;
  }
  const dateRange = report.period ? `${date(report.period)}${report.periodEnd ? ' – ' + date(report.periodEnd) : ''} (UTC)` : '';
  return `<section class="account-usage section-stack">
    <header class="section-heading">
      <div class="section-head"><h3>Account usage</h3>${dateRange ? `<p>Billing period ${dateRange}</p>` : ''}</div>
      <p>Current Standard storage · <strong>${storageSize(report.bytes)}</strong></p>
    </header>
    ${meters.map(meter).join('')}
    ${warning(meters.filter(m => m.used >= m.limit), 'Allowance reached')}
    ${warning(meters.filter(m => m.used >= 0.8 * m.limit && m.used < m.limit), 'Approaching allowance')}
  </section>`;
}

function monthlyCosts(report, manage) {
  const payment = report.custom ? 'Billing managed by contract' : paymentNames[report.payment] || paymentNames.unknown;
  const attention = !report.custom && ['missing', 'expired'].includes(report.payment);
  const forecast = periodEstimate(report);
  return `<section class="monthly-costs section-stack">
    <div class="section-head"><h3>Monthly costs</h3><span class="hint">${h(report.subscription || 'Check plan in Cloudflare')}</span></div>
    <dl class="cost-breakdown">
      <div${forecast ? ' class="forecast"' : ''}><dt>Projected this period</dt><dd>${forecast || 'Insufficient data'}</dd></div>
      <div><dt>Reported so far</dt><dd>${Number.isFinite(report.cost) ? usd.format(report.cost) : 'Unavailable'}</dd></div>
      <div><dt>Storage only (full month)</dt><dd>${h(storageEstimate(report))}</dd></div>
    </dl>
    <p class="hint">We use your current storage across all buckets and public Standard rates before tax. The projection includes requests at the current rate. You can go over the free request allowance even if you store less than 10 GB. <a href="/setup/faq#request-pricing">Estimate costs by view count</a></p>
    <div class="payment-details"><p${attention ? ' class="feedback error" role="status"' : ''}>${payment}</p>${manage}</div>
  </section>`;
}

export function billingPanel(r2, report, csrf) {
  if (!r2?.accountId)
    return '<p><a href="https://dash.cloudflare.com/?to=/:account/r2/overview">Activate R2 in Cloudflare</a> and add a primary payment method. The included storage covers 10 GB kept for a full month. Requests have a separate allowance.</p>' +
      '<p class="hint">Once you connect a private bucket, you can turn on automatic usage and billing reports.</p>';
  const manage = `<a href="https://dash.cloudflare.com/${h(r2.accountId)}/billing">Manage payment and budget alerts<span aria-hidden="true"> ↗</span></a>`;
  const controls = reportingControls(r2, report, csrf);
  const full = report && report.billingAccess !== false;
  const replacing = ['token', 'invalid', 'incomplete'].includes(r2.reportingStep);
  if (full && !replacing) {
    return `<div id="reporting" class="billing-report section-stack">
      <div class="billing-summary">${accountUsage(report)}${monthlyCosts(report, manage)}</div>
      ${controls}</div>`;
  }
  const usage = report && !full ? `<div class="section-stack">
    <dl class="fact-grid"><div><dt>Account Standard storage</dt><dd>${storageSize(report.bytes)}</dd></div>
      <div><dt>Full month of storage only</dt><dd>${h(storageEstimate(report))}</dd></div></dl>
    <p class="hint">Includes 10 GB-month of Standard storage across all buckets. Estimated at public rates before requests and tax.</p></div>` : '';
  return `<div id="reporting" class="billing-report section-stack">${usage}${controls}${manage}</div>`;
}
