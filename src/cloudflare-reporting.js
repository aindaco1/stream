import { createHash, randomBytes } from 'node:crypto';
import { readBoundedJson } from '@dustwave/worker-core/response-body';
import { cloudflareReport } from './storage-billing.js';

const endpoint = 'https://dash.cloudflare.com/oauth2/';
const scopes = ['workers-r2.metadata_read', 'account-analytics.read', 'offline_access'];
export const reportingPath = '/setup/r2/billing';
export const reportingCallback = reportingPath + '/callback';
const random = () => randomBytes(32).toString('base64url');
const valid = value => typeof value === 'string' && /^[!-~]{1,8192}$/.test(value);

async function request(env, fetchImpl, path, fields) {
  const basic = Buffer.from(env.CLOUDFLARE_OAUTH_CLIENT_ID + ':' + env.CLOUDFLARE_OAUTH_CLIENT_SECRET).toString('base64');
  const response = await fetchImpl(endpoint + path, {
    method: 'POST', redirect: 'manual', cache: 'no-store', credentials: 'omit',
    headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(fields), signal: AbortSignal.timeout(10000)
  });
  if (path === 'revoke' || !response.ok) {
    await response.body?.cancel();
    return response.ok;
  }
  const data = await readBoundedJson(response, 32768);
  const refresh = data.refresh_token ?? fields.refresh_token;
  const seconds = Number(data.expires_in);
  if (!valid(data.access_token) || !valid(refresh) || !Number.isSafeInteger(seconds) || seconds <= 0 ||
      data.token_type?.toLowerCase() !== 'bearer' ||
      (data.scope && data.scope.split(/\s+/).some(scope => !scopes.includes(scope)))) return null;
  return { access: data.access_token, refresh, expires: Date.now() + seconds * 1000 };
}

async function revoke(env, fetchImpl, grant) {
  // Forget locally even if Cloudflare is unreachable. The dashboard also
  // lets the filmmaker remove an authorization directly.
  const results = await Promise.all(['refresh', 'access'].map(kind =>
    request(env, fetchImpl, 'revoke', { token: grant[kind], token_type_hint: kind + '_token' }).catch(() => false)));
  return results.every(Boolean);
}

const configured = env => Boolean(env.CLOUDFLARE_OAUTH_CLIENT_ID && env.CLOUDFLARE_OAUTH_CLIENT_SECRET);

async function checkReport({ store, env, fetchImpl, owner, bucket, exchange, entered, automatic = false }) {
  const account = bucket.accountId;
  const lease = store.claimReport(owner, account, automatic);
  if (!lease) return 'busy';
  const read = service => store.providerData(owner, service, account);
  const update = {};
  let grant;
  try {
    const previous = read('cf-report');
    if (exchange) {
      grant = await request(env, fetchImpl, 'token', exchange);
      if (!grant) return 'unavailable';
    } else grant = read('cf-usage');
    if (!exchange && grant && grant.expires <= Date.now() + 60000) {
      if (!configured(env)) return 'unavailable';
      grant = await request(env, fetchImpl, 'token', { grant_type: 'refresh_token', refresh_token: grant.refresh });
      if (!grant) return 'renew';
      // Persist a rotated refresh token even if the subsequent API read fails.
      update.grant = grant;
    }
    const token = entered || read('cf-token');
    if (!grant && !token) return 'unavailable';
    const report = await cloudflareReport(bucket, token, fetchImpl, Date.now(), grant?.access ?? token);
    if (grant && !report.usageAccess) return exchange ? 'account' : 'renew';
    if (token && !report.billingAccess) {
      if (entered) return 'invalid';
      if (!report.usageAccess || previous?.billingAccess !== false) return 'unavailable';
    }
    // A temporary API failure must not clear a previously confirmed payment
    // problem or silently replace working access with a weaker credential.
    const lostAccess = ['usageAccess', 'metadataAccess', 'analyticsAccess'].some(key => previous?.[key] && !report[key]);
    if (lostAccess || (previous?.payment && previous.payment !== 'unknown' && report.payment === 'unknown'))
      return entered ? 'incomplete' : 'unavailable';
    if (exchange) update.grant = grant;
    if (entered) update.token = entered;
    update.report = { ...report, oauth: Boolean(grant) };
    return null;
  } catch {
    return 'unavailable';
  } finally {
    update.failed = !exchange && !entered && !update.report;
    const saved = store.finishReport(owner, account, lease, update);
    if (grant && ((exchange && !update.report) || (!saved && update.grant))) await revoke(env, fetchImpl, grant);
  }
}

export async function refreshDueReports(store, env, fetchImpl = fetch) {
  const batch = store.dueReports();
  await Promise.all(batch.map(({ owner, bucket }) =>
    checkReport({ store, env, fetchImpl, owner, bucket, automatic: true })));
  return batch.length;
}

export function createReportingHandler({ store, env, fetchImpl }) {
  return async function reporting({ req, path, session, origin, params, readForm, reject, redirect }) {
    const callback = path === reportingCallback;
    if (req.method !== (callback ? 'GET' : 'POST')) return reject(405, 'Use Storage settings.');
    let data;
    try { data = callback ? {} : await readForm(req); }
    catch { return reject(400, 'Use Storage settings.'); }
    if (!callback && data.csrf !== session.csrf) return reject(403, 'Reload Storage settings.');
    const { owner } = session;
    const bucket = store.maker(owner).r2;
    if (!bucket || (!callback && bucket.accountId !== data.account)) return reject(409, 'The storage account changed.');
    const account = bucket.accountId;
    const read = service => store.providerData(owner, service, account);
    const save = (service, value) => store.saveProvider(owner, service, account, value);
    const clear = service => store.clearProvider(owner, service, account);
    const back = status => redirect('/setup/settings' + (status ? '?reporting=' + status + '#reporting' : '#storage'),
      { 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    const uri = origin + reportingCallback;
    try {
      if (data.action === 'disconnect') {
        const grant = store.disconnectReport(owner, account);
        if (grant && (!configured(env) || !await revoke(env, fetchImpl, grant))) return back('revoke');
        return back();
      }
      if (data.action === 'connect') {
        if (!configured(env)) return back('unavailable');
        const state = random(), verifier = random();
        save('cf-oauth', { state, verifier, session: session.csrf, uri, until: Date.now() + 600000 });
        const url = new URL('auth', endpoint);
        url.search = new URLSearchParams({
          client_id: env.CLOUDFLARE_OAUTH_CLIENT_ID, response_type: 'code', redirect_uri: uri,
          scope: scopes.join(' '), state, code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url')
        });
        return redirect(url.href, { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      }
      let exchange;
      if (callback) {
        const pending = read('cf-oauth');
        if (!configured(env) || !pending || pending.uri !== uri || pending.session !== session.csrf ||
            pending.until <= Date.now() || params.getAll('state').length !== 1 ||
            pending.state !== params.get('state')) return back('expired');
        clear('cf-oauth');
        if (params.has('error')) return back(params.get('error') === 'access_denied' ? 'cancelled' : 'unavailable');
        if (params.getAll('code').length !== 1 || !valid(params.get('code'))) return back('expired');
        exchange = { grant_type: 'authorization_code', code: params.get('code'), redirect_uri: uri, code_verifier: pending.verifier };
      } else if (data.action !== 'refresh') return reject(400, 'Use Storage settings.');
      const entered = data.token?.trim();
      if ((data.token !== undefined && !entered) || (entered && !/^[!-~]{8,256}$/.test(entered))) return back('invalid');
      const status = await checkReport({ store, env, fetchImpl, owner, bucket, exchange, entered });
      if (!status && exchange && read('cf-report')?.billingAccess === false) return back('billing');
      return back(status);
    } catch {
      // Never reflect provider errors, callback codes or credentials into responses.
      return back('unavailable');
    }
  };
}
