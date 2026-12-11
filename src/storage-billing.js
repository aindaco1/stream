import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { escapeHtml as h } from './film-embed.js';
import { hidden } from './offer-fields.js';

const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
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
  const operations = (used, included, price) =>
    Math.ceil(Math.max(0, used * multiplier - included) / 1e6) * price;
  const requests = operations(report.classA, 1e6, 4.5) + operations(report.classB, 1e7, 0.36);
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

export async function cloudflareReport(bucket, token, fetchImpl = fetch, now = Date.now()) {
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + bucket.accountId;
  async function query(path, pages = false, headers = {}) {
    try {
      let result = [];
      for (let page = 1; page <= 100; page++) {
        const url = new URL(base + path);
        if (pages) url.searchParams.set('page', page);
        const response = await fetchImpl(url, {
          redirect: 'error',
          headers: { Authorization: 'Bearer ' + token, ...headers },
          signal: AbortSignal.timeout(10000)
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
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const data = await readBoundedJson(response, 32768);
      const latest = data.data?.viewer?.accounts?.[0]?.r2StorageAdaptiveGroups?.[0]?.max;
      return !data.errors?.length && Number.isFinite(latest?.payloadSize)
        ? latest.payloadSize + (latest.metadataSize || 0)
        : null;
    } catch {
      return null;
    }
  }
  const [methods, subs, storage, charges, details, bucketBytes] = await Promise.all([
    query('/payment-methods', true),
    query('/subscriptions', true),
    query('/r2/metrics'),
    query('/billable-usage'),
    query('/r2/buckets/' + encodeURIComponent(bucket.bucket), false, {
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
    bucketBytes,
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

export function billingPanel(r2, report, csrf) {
  const billing = 'https://dash.cloudflare.com/' + (r2?.accountId || '?to=/:account') + '/billing';
  if (!r2?.accountId)
    return '<p>Activate R2 in Cloudflare and add a primary payment method. Your account includes 10 GB of Standard storage held for a full month. Cloudflare bills additional usage automatically. <a href="https://dash.cloudflare.com/?to=/:account/r2/overview">Activate R2 in Cloudflare</a></p>';
  const row = (label, value) => '<dt>' + label + '</dt><dd>' + h(value) + '</dd>';
  function meter(label, used, limit, unit) {
    if (!Number.isFinite(used)) return row(label, 'Account usage unavailable');
    const pct = Math.floor((100 * used) / limit);
    return row(
      label,
      fmt.format(used) +
        ' / ' +
        fmt.format(limit) +
        ' ' +
        unit +
        ' (' +
        pct +
        '%)' +
        (pct >= 100 ? ' · Included allowance reached' : pct >= 80 ? ' · Approaching allowance' : '')
    );
  }
  return `<section><h3>Cloudflare billing and usage</h3><p>${report?.custom ? 'Billing managed by contract' : paymentNames[report?.payment] || paymentNames.unknown}. <a href="${h(billing)}">Manage payment and budget alerts in Cloudflare</a></p>
    <dl>${row('R2 subscription', report?.subscription || 'Check in Cloudflare')}${row('Bucket storage class', report?.storageClass || 'Unverified')}
    ${row('Storage in this bucket', Number.isFinite(report?.bucketBytes) ? fmt.format(report.bucketBytes / decGB) + ' GB' : 'Unavailable')}
    ${row('Standard storage across this account', Number.isFinite(report?.bytes) ? fmt.format(report.bytes / decGB) + ' GB' : 'Unavailable')}
    ${meter('Standard storage this period', report?.storageUsed, 10, 'GB-month')}${meter('Class A operations', report?.classA, 1e6, 'requests')}${meter('Class B operations', report?.classB, 1e7, 'requests')}
    ${row('R2 charges reported this period', Number.isFinite(report?.cost) ? usd.format(report.cost) : 'Unavailable')}
    ${row('Projected Standard storage and operations this period', periodEstimate(report) || 'Insufficient billing-period data')}${row('Full month at current Standard storage', storageEstimate(report))}</dl>
    <p>The period forecast assumes current stored bytes and the observed request rate continue. Full-month storage excludes requests. Estimates use public Standard rates and exclude taxes. Cloudflare bills the account across all its buckets. ${report?.checked ? 'Last checked ' + h(new Date(report.checked).toISOString()) + '.' : ''} ${report?.period ? 'Billing period began ' + h(report.period.slice(0, 10)) + (report.periodEnd ? ' through ' + h(report.periodEnd.slice(0, 10)) : '') + '.' : ''}</p>
    <form method="post" action="/setup/r2/billing">${hidden('csrf', csrf)}${hidden('account', r2.accountId)}<label>Account reporting token <input type="password" name="token" autocomplete="off" maxlength="256" ${report ? '' : 'required'}></label>
    <p>Use an account-limited Cloudflare token with Billing Read and R2 storage read access. Optional Account Analytics Read enables bucket size. Stream encrypts it for refreshes. The separate bucket key handles film playback.</p>
    <button name="action" value="refresh">Check billing and usage</button>${report ? '<button class="secondary" name="action" value="disconnect">Disconnect reporting</button>' : ''}</form></section>`;
}
