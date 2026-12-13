import { randomBytes } from 'node:crypto';
import { vimeoOAuth, vimeoProfile } from './vimeo-import.js';
import { escapeHtml as h } from './film-embed.js';
import { hidden } from './offer-fields.js';
import { billingForBucket, periodEstimate, storageEstimate } from './storage-billing.js';

import { path, size, videos, activityView, jobControls, libraryRows, libraryView } from './vimeo-library-view.js';

const connectionPath = path + '?tab=connection';
const base = 'https://api.vimeo.com/oauth/authorize';
const pageNumber = value => Math.max(1, Math.min(100000, Number.parseInt(value, 10) || 1));

export async function vimeoWorkspace({
  store,
  owner,
  session,
  env,
  configured,
  origin,
  req,
  params,
  readForm,
  redirect,
  reject,
  page,
  json,
  fetchImpl,
  kick
}) {
  const post = req.method === 'POST';
  if (!post && req.method !== 'GET') return reject(405, 'Open Vimeo import.');
  const callback = origin + path + '/callback';
  const connected = store.providerData(owner, 'vimeo', 'connection');
  const bucket = store.maker(owner).r2;
  const form = (action, inner) =>
    '<form method="post" action="' +
    path +
    '">' +
    hidden('csrf', session.csrf) +
    hidden('action', action) +
    inner +
    '</form>';
  const showConnection = !connected || ['connection', 'connections'].includes(params.get('tab'));
  const navigation = `<nav class="tab-bar subtabs" aria-label="Vimeo import">
    ${connected ? `<a href="${path}"${showConnection ? '' : ' aria-current="page"'}>Library</a>` : ''}
    <a href="${connectionPath}"${showConnection ? ' aria-current="page"' : ''}>Connection</a></nav>`;

  const part = params.get('part');
  try {
    if (req.url.split('?')[0] === path + '/callback') {
      if (!configured) return reject(503, 'Vimeo connection is unavailable.');
      const pending = store.providerData(owner, 'vimeo', 'oauth');
      if (
        post ||
        !pending ||
        !(pending.until > Date.now()) ||
        pending.session !== session.csrf ||
        params.getAll('state').length !== 1 ||
        params.getAll('code').length > 1 ||
        params.get('state') !== pending.state
      )
        return reject(403, 'Start Vimeo connection again.');
      store.clearProvider(owner, 'vimeo', 'oauth');
      const code = params.get('code');
      if (params.has('error') || !code?.trim() || code.length > 2048) return redirect(path);
      const connection = await vimeoOAuth(code, callback, env, fetchImpl);
      if (connected && connected.account !== connection.account) {
        store.vimeoDisconnect(owner);
        store.vimeoClearLibrary(owner, '');
      }
      store.saveProvider(owner, 'vimeo', 'connection', connection);
      if (!store.vimeoIndex(owner, connection.account)) {
        store.vimeoStartIndex(owner, connection.account);
        kick();
      }
      return redirect(path);
    }
    const data = post ? await readForm(req, 16384, ['visible', 'selected']) : {};
    if (post && data.csrf !== session.csrf) return reject(403, 'Reload Vimeo import.');
    if (data.action === 'connect') {
      if (!configured) return reject(503, 'Vimeo connection is unavailable.');
      const state = randomBytes(32).toString('hex');
      store.saveProvider(owner, 'vimeo', 'oauth', {
        state,
        session: session.csrf,
        until: Date.now() + 600000
      });
      const authorization =
        base +
        '?' +
        new URLSearchParams({
          client_id: env.VIMEO_CLIENT_ID,
          response_type: 'code',
          redirect_uri: callback,
          scope: 'public private video_files email',
          state
        });
      return page(
        navigation + '<p><a class="primary-link" href="' +
          h(authorization) +
          '" rel="noreferrer">Authorize access on Vimeo</a></p>'
      );
    }
    if (!configured && connected && !['disconnect', 'cancel'].includes(data.action)) {
      if (post || part) return reject(503, 'Vimeo import is coming soon.');
      return page(`<section class="import-card"><h2>Vimeo import is coming soon</h2>
        <p>You can still upload your original from the Dashboard or disconnect your Vimeo account here.</p>
        ${form('disconnect', '<button>Disconnect Vimeo</button>')}</section>`);
    }
    if (!connected) {
      if (part) return reject(409, 'Vimeo was disconnected.');
      if (!configured) return page(navigation + `<section class="import-card"><h2>Upload your original</h2>
        <p>Vimeo import is coming soon. If you need a copy, <a href="https://help.vimeo.com/hc/en-us/articles/29641523095057-How-to-download-a-video-from-my-library">download your film from Vimeo</a> and choose the original file if it’s available.</p>
        <div class="film-actions"><a class="primary-link" href="/setup/dashboard/new">Add a film</a></div></section>`);
      return page(navigation + `<section class="import-card"><h2>Connect your Vimeo account</h2>
        <p>Choose the Vimeo account that owns the videos you want to import.</p>
        ${form('connect', '<button>Connect Vimeo</button>')}</section>`);
    }
    if (data.action === 'cancel' || data.action === 'retry') {
      store.vimeoControl(owner, data.job, data.action);
      kick();
      return redirect(path);
    }
    if (data.action === 'disconnect') {
      store.vimeoDisconnect(owner);
      store.clearProvider(owner, 'vimeo', 'connection');
      store.clearProvider(owner, 'vimeo', 'oauth');
      store.vimeoClearLibrary(owner, '');
      kick();
      return redirect(path);
    }
    if (data.action === 'refresh') {
      store.vimeoStartIndex(owner, connected.account);
      kick();
      return redirect(path);
    }
    if (showConnection) {
      let profile = connected, unavailable = false;
      try { profile = await vimeoProfile(connected, fetchImpl); }
      catch { unavailable = true; }
      const accountName = profile.name || connected.name || `Vimeo account ${connected.account.slice(7)}`;
      return page(navigation + `<section class="import-card"><h2>${h(accountName)}</h2>
        <dl class="fact-grid"><div><dt>Email address</dt><dd>${h(profile.email || (unavailable ? 'Unavailable' : 'Vimeo has not shared an email address'))}</dd></div>
        <div><dt>Vimeo account ID</dt><dd>${h(connected.account.slice(7))}</dd></div></dl>
        ${unavailable ? '<p class="hint">We couldn\'t get the latest account details from Vimeo.</p>' : ''}
        <div class="inline-actions">${!profile.email && configured ? form('connect', '<button class="secondary">Authorize email access</button>') : ''}
        ${form('disconnect', '<button class="secondary">Disconnect</button>')}</div></section>`);
    }
    const account = connected.account;
    let index = store.vimeoIndex(owner, account);
    if (!index && !post && !part) {
      store.vimeoStartIndex(owner, account);
      kick();
      index = store.vimeoIndex(owner, account);
    }
    if (part === 'index') return json({ status: index?.status || 'error' });
    if (index?.status !== 'ready') {
      if (part || post) return reject(409, 'Your library changed. Reopen it to continue.');
      return page(navigation + (index?.status === 'loading'
        ? '<section class="import-card" data-index-loading><h2><span class="import-spinner" aria-hidden="true"></span> Loading library</h2><p role="status">Getting the list of videos from Vimeo.</p></section>'
        : '<section class="import-card" data-index-error><h2>Library unavailable</h2><p>Reload this page to try again.</p></section>'));
    }
    const batch = index.batch;
    if ((post || part) && (post ? data.batch : params.get('batch')) !== batch) return reject(409, 'Your library changed. Review the selection.');
    const pageNo = pageNumber(data.page || params.get('page'));
    const url = n => n === 1 ? path : path + '?page=' + n;
    const context = hidden('batch', batch);
    if (['page', 'all', 'folder', 'clear'].includes(data.action)) {
      const bulk = ['all', 'clear'].includes(data.navigate) ? data.navigate : data.action;
      const version = store.vimeoSelect(owner, batch, account, bulk, data.visible || [], data.selected || [], data.folder || '',
        data.version === undefined ? undefined : Number(data.version));
      if (version === null) return reject(409, 'Your selection changed. Reopen the library.');
      if (part === 'selection') return json({ version });
      if (data.navigate === 'review') return redirect(path + '?step=review');
      return redirect(url(Math.max(1, pageNo + (data.navigate === 'next' ? 1 : data.navigate === 'previous' ? -1 : 0))));
    }
    if (part === 'progress') {
      const ids = params.getAll('job');
      if (ids.length > 50) return reject(400, 'Too many transfer statuses requested.');
      const jobs = store.vimeoJobStates(owner, account, ids);
      const activity = store.vimeoActivity(owner, account);
      return json({ remaining: activity.remaining, activity: activityView(activity),
        jobs: jobs.map(job => ({ id: job.id, status: job.status, html: jobControls(job, form) })) });
    }
    const list = store.vimeoList(owner, batch, account, pageNo);
    if (part === 'summary') return json({ summary: list.summary, version: list.selectionVersion });
    if (part === 'rows') return json({ html: libraryRows(list.rows, form), next: pageNo * 50 < list.total, version: list.selectionVersion });
    if (!post && params.get('step') !== 'review') {
      const earlierPage = pageNumber(params.get('earlier'));
      return page(navigation + libraryView(list, { activity: store.vimeoActivity(owner, account),
        earlier: store.vimeoEarlierJobs(owner, account, batch, earlierPage), earlierPage, pageNo, batch, csrf: session.csrf, form }));
    }
    const { summary, selectionVersion } = list;
    const billing = bucket && billingForBucket(store, owner, bucket);
    if (data.action === 'import') {
      if (!bucket?.uploads || data.destination !== JSON.stringify(bucket))
        return reject(409, 'Review the destination bucket in Storage.');
      if (['missing', 'expired'].includes(billing?.payment) && !billing.custom)
        return page(
          '<p>Update your primary payment method and recheck it in <a href="/setup/settings#storage">Storage</a>.</p>'
        );
      if (
        !billing?.custom &&
        (!billing?.checked || billing.payment === 'unknown' || billing.checked < Date.now() - 86400000) &&
        data.billing !== 'reviewed'
      )
        return reject(422, 'Review billing and your payment method in Cloudflare before importing.');
      if (data.rights !== 'yes' || (summary.copies && data.renditions !== 'yes'))
        return reject(422, 'Confirm rights and the selected copies.');
      const rights = {
        version: 'film-distribution-v2',
        statement: 'I own these films or have permission to distribute them through Stream.',
        acceptedAt: new Date().toISOString()
      };
      if (
        !store.vimeoQueueSelection(
          owner,
          batch,
          account,
          bucket,
          rights,
          Number(data.count),
          Number(data.bytes),
          Number(data.selectionVersion)
        )
      )
        return reject(409, 'Your selection changed. Review it again.');
      kick();
      return redirect(path);
    }
    const now = Date.now();
    const estimate = periodEstimate(billing, summary.bytes, now);
    const beforeImport = estimate && periodEstimate(billing, 0, now);
    const fact = (label, value, note) => `<div><dt>${label}</dt><dd>${h(value)}${note ? `<br><small class="hint">${h(note)}</small>` : ''}</dd></div>`;
    const preview = `<header class="section-heading"><h2>Review import</h2><p class="hint">Each film starts out private. You can find it on your Dashboard.</p></header>
      <dl class="metric-strip">${fact('Videos selected', summary.count)}${fact('Additional storage', size(summary.bytes))}${fact('Destination bucket', bucket?.bucket || 'Choose a bucket')}</dl>
      ${bucket ? `<dl class="fact-grid">${Number.isFinite(billing?.bytes) ? fact('Current full-month storage', storageEstimate(billing)) : ''}
        ${fact(Number.isFinite(billing?.bytes) ? 'Full-month storage after import' : 'Monthly cost of added storage', storageEstimate(billing, summary.bytes))}
        ${estimate ? fact('Estimated R2 account cost this billing period', estimate, beforeImport === estimate ? 'Same estimate before and after import' : `${beforeImport} before import`) : ''}</dl>
        <p class="hint">The monthly figures cover storage only. ${estimate ? 'For this billing period, we count all your R2 Standard buckets and add the selected files for the rest of the period. We assume requests to read and write files continue at the same rate. ' : ''}Estimates are before tax. <a href="/setup/settings#storage">Review storage and billing</a></p>` : ''}
      ${!bucket?.uploads ? '<p class="feedback">Enable uploads in <a href="/setup/settings#storage">Storage settings</a> to import these films.</p>' : ''}`;
    const confirm =
      bucket?.uploads && summary.count
        ? form(
            'import',
            context +
              hidden('destination', JSON.stringify(bucket)) +
              hidden('selectionVersion', selectionVersion) +
              hidden('count', summary.count) +
              hidden('bytes', summary.bytes) +
              (!billing?.custom &&
              (!billing?.checked || billing.payment === 'unknown' || billing.checked < Date.now() - 86400000)
                ? '<p>We haven\'t been able to confirm your payment method recently. <a href="https://dash.cloudflare.com/' +
                  h(bucket.accountId) +
                  '/billing" target="_blank" rel="noreferrer">Review payment method at Cloudflare</a></p><label><input type="checkbox" name="billing" value="reviewed" required> I reviewed my Cloudflare payment method and accept usage charges.</label>'
                : '') +
              '<label><input type="checkbox" name="rights" value="yes" required> I have distribution rights for the selected videos.</label>' +
              (summary.copies
                ? `<label><input type="checkbox" name="renditions" value="yes" required aria-describedby="vimeo-streaming-terms"> ${summary.copies === 1
                    ? `Import the streaming copy of "${h(summary.copyTitle)}"`
                    : `Import ${summary.copies} films using streaming copies from Vimeo`}</label>
                  <p class="hint" id="vimeo-streaming-terms">${summary.copies === 1 ? 'Vimeo didn\'t send the original file for this film.' : 'Vimeo didn\'t send the original files for these films.'} You can rent out a streaming copy or send a private screening link. To sell a download, you\'ll need the original file.</p>`
                : '') +
              '<button>Import ' +
              videos(summary.count) +
              '</button>'
          )
        : '';
    return page(navigation + `<section class="import-card section-stack">${preview}
      ${summary.count ? confirm : '<p class="empty-panel">Choose at least one eligible video to import.</p>'}
      <a href="${path}">Back to video selection</a></section>`);
  } catch (error) {
    return page(
      '<p role="alert">' +
        h(error.vimeo ? error.message : 'Vimeo is temporarily unavailable. Retry from your library.') +
        '</p><a href="' +
        path +
        '">Return to import</a>'
    );
  }
}
