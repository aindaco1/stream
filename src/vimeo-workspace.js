import { randomBytes } from 'node:crypto';
import { vimeoOAuth } from './vimeo-import.js';
import { escapeHtml as h } from './film-embed.js';
import { hidden } from './offer-fields.js';
import { billingForBucket, periodEstimate, storageEstimate } from './storage-billing.js';

const path = '/setup/vimeo';
const base = 'https://api.vimeo.com/oauth/authorize';
const size = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(n / 1e9) + ' GB';

export async function vimeoWorkspace({
  store,
  owner,
  session,
  env,
  origin,
  req,
  params,
  readForm,
  redirect,
  reject,
  page,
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
  const jobPage = Math.max(1, Math.min(10000, Number.parseInt(params.get('transfers'), 10) || 1));
  const jobs = store.vimeoJobs(owner, jobPage);
  const history = jobs.length
    ? '<h2>Transfers</h2>' +
      jobs
        .map(
          (j) =>
            '<p>' +
            h(j.item.title) +
            ' · ' +
            h(j.status) +
            ' · ' +
            size(j.done) +
            ' / ' +
            size(j.item.size) +
            (j.error ? ' · ' + h(j.error) : '') +
            (j.status === 'ready' ? ' · <a href="/setup/dashboard#' + j.id + '">Open film</a>' : '') +
            '</p>' +
            (j.status === 'error'
              ? form('retry', hidden('job', j.id) + '<button>Retry transfer</button>')
              : '') +
            (['error', 'working', 'queued'].includes(j.status)
              ? form('cancel', hidden('job', j.id) + '<button>Cancel transfer</button>')
              : '')
        )
        .join('') +
      '<p><a href="' +
      path +
      '?transfers=' +
      jobPage +
      '">Refresh transfer status</a></p>' +
      (jobPage > 1 ? '<a href="?transfers=' + (jobPage - 1) + '">Newer transfers</a> ' : '') +
      (jobs.length === 100 ? '<a href="?transfers=' + (jobPage + 1) + '">Older transfers</a>' : '')
    : jobPage > 1
      ? '<p>No more transfers. <a href="?transfers=1">Latest transfers</a></p>'
      : '';
  if (!env.VIMEO_CLIENT_ID || !env.VIMEO_CLIENT_SECRET)
    return page(
      '<p>Vimeo import is awaiting operator connection. You can <a href="/setup/dashboard/new">upload your original</a> now.</p>' +
        history
    );
  try {
    if (req.url.split('?')[0] === path + '/callback') {
      const pending = store.providerData(owner, 'vimeo', 'oauth');
      if (
        post ||
        !pending ||
        pending.until < Date.now() ||
        pending.session !== session.csrf ||
        params.get('state') !== pending.state
      )
        return reject(403, 'Start Vimeo connection again.');
      store.clearProvider(owner, 'vimeo', 'oauth');
      if (!params.get('code')) return redirect(path);
      const connection = await vimeoOAuth(params.get('code'), callback, env, fetchImpl);
      if (connected && connected.account !== connection.account) {
        store.vimeoDisconnect(owner);
        store.vimeoClearLibrary(owner, '');
      }
      store.saveProvider(owner, 'vimeo', 'connection', connection);
      return redirect(path);
    }
    const data = post ? await readForm(req, 16384, ['visible', 'selected']) : {};
    if (post && data.csrf !== session.csrf) return reject(403, 'Reload Vimeo import.');
    if (data.action === 'connect') {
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
          scope: 'public private video_files',
          state
        });
      return page(
        '<p><a class="primary-link" href="' +
          h(authorization) +
          '" rel="noreferrer">Authorize access on Vimeo</a></p>'
      );
    }
    if (data.action === 'cancel' || data.action === 'retry') {
      store.vimeoControl(owner, data.job, data.action);
      kick();
      return redirect(path);
    }
    if (!connected)
      return page(
        '<p>Connect the Vimeo account that owns your films. Stream requests read access to videos and available files.</p>' +
          form('connect', '<button>Connect Vimeo</button>') +
          history
      );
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
    const index = store.vimeoIndex(owner, connected.account);
    const control =
      form('refresh', '<button>Load Vimeo library</button>') +
      form('disconnect', '<button>Disconnect Vimeo</button>');
    const heading = '<p>Connected to ' + h(connected.name || connected.account) + '.</p>';
    if (index?.status === 'loading')
      return page(
        heading +
          '<p>Reading your library in the background. Finished ' +
          (index.page - 1) +
          ' pages.</p><p><a href="' +
          path +
          '">Refresh library status</a></p>' +
          history +
          form('disconnect', '<button>Disconnect Vimeo</button>')
      );
    if (index?.status !== 'ready')
      return page(
        heading +
          (index?.status === 'error'
            ? '<p>Vimeo could not finish reading this library. Reconnect or load it again.</p>'
            : '') +
          control +
          history
      );
    const batch = index.batch,
      account = connected.account;
    if (post && data.batch !== batch) return reject(409, 'Your library changed. Review the selection.');
    const pageNo = Math.max(1, Math.min(100000, parseInt(data.page || params.get('page'), 10) || 1));
    const folder = String(data.folder || params.get('folder') || '').slice(0, 250);
    const url = (n) => path + '?' + new URLSearchParams({ page: n, folder });
    const context = hidden('batch', batch) + hidden('page', pageNo) + hidden('folder', folder);
    if (['page', 'all', 'folder', 'clear'].includes(data.action)) {
      store.vimeoSelect(owner, batch, account, data.action, data.visible || [], data.selected || [], folder);
      return redirect(url(pageNo));
    }
    const { rows, total, folders, summary, selectionVersion } = store.vimeoList(
      owner,
      batch,
      account,
      pageNo,
      folder
    );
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
    const filters =
      '<form method="get"><label>Folder <select name="folder"><option value="">Entire library</option>' +
      folders
        .map(
          (f) =>
            '<option value="' +
            h(f.id) +
            '"' +
            (folder === f.id ? ' selected' : '') +
            '>' +
            h(f.name) +
            '</option>'
        )
        .join('') +
      '</select></label><button>Show folder</button></form>';
    const selection =
      form('all', context + '<button>Select entire eligible library</button>') +
      (folder ? form('folder', context + '<button>Select this folder</button>') : '') +
      form('clear', context + '<button>Clear selection</button>');
    const list = form(
      'page',
      context +
        rows
          .map(
            (i) =>
              '<label><input type="checkbox" name="selected" value="' +
              h(i.id) +
              '"' +
              (i.selected ? ' checked' : '') +
              (i.eligible ? '' : ' disabled') +
              '> ' +
              h(i.title) +
              (i.changed ? ' · Updated cut, imports as a new film' : '') +
              ' · ' +
              Math.ceil(i.duration / 60) +
              ' min · ' +
              size(i.size) +
              ' · ' +
              h(
                i.reason ||
                  (!i.eligible
                    ? 'Already in transfers'
                    : i.original
                      ? 'Original'
                      : 'Viewing copy' + (i.height ? ' (' + i.height + 'p)' : ''))
              ) +
              '</label>' +
              (i.eligible ? hidden('visible', i.id) : '')
          )
          .join('') +
        '<button>Save selections on this page</button>'
    );
    const pages =
      (pageNo > 1 ? '<a href="' + h(url(pageNo - 1)) + '">Previous page</a> ' : '') +
      (pageNo * 50 < total ? '<a href="' + h(url(pageNo + 1)) + '">Next page</a>' : '');
    const preview =
      '<h2>Selected for import</h2><p>' +
      summary.count +
      ' videos · ' +
      size(summary.bytes) +
      ' additional storage</p>' +
      (bucket
        ? '<p>Destination: ' +
          h(bucket.bucket) +
          '. ' +
          (Number.isFinite(billing?.bytes)
            ? 'Current full-month storage ' +
              storageEstimate(billing) +
              '. Estimated full month after import: '
            : 'Estimated monthly cost for the added Standard storage: ') +
          storageEstimate(billing, summary.bytes) +
          '. ' +
          (periodEstimate(billing, summary.bytes)
            ? 'Projected Standard storage and requests this billing period: ' +
              periodEstimate(billing, summary.bytes) +
              '. '
            : '') +
          'Full-month figures cover Standard storage only. Taxes are additional. <a href="/setup/settings#storage">Review storage and billing</a></p>'
        : '');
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
                ? '<p>Stream has no recent billing confirmation. <a href="https://dash.cloudflare.com/' +
                  h(bucket.accountId) +
                  '/billing" target="_blank" rel="noreferrer">Review payment method at Cloudflare</a></p><label><input type="checkbox" name="billing" value="reviewed" required> I reviewed my Cloudflare payment method and accept usage charges.</label>'
                : '') +
              '<label><input type="checkbox" name="rights" value="yes" required> I have distribution rights for the selected videos.</label>' +
              (summary.copies
                ? '<label><input type="checkbox" name="renditions" value="yes" required> Use ' +
                  summary.copies +
                  ' viewing copies for streaming only.</label>'
                : '') +
              '<button>Import ' +
              summary.count +
              ' videos</button>'
          )
        : '';
    return page(heading + filters + selection + list + pages + preview + confirm + history + control);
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
