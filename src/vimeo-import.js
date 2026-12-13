import { createHash } from 'node:crypto';
import { readBoundedJson, readBoundedBytes } from '@dustwave/worker-core/response-body';
import { createFilmUploads, UPLOAD_PART_BYTES } from './film-upload.js';
import { createR2Source, MAX_FILE_BYTES } from './source.js';
import { openFilm } from './media.js';

const api = 'https://api.vimeo.com';
const fields =
  'uri,name,description,duration,user.uri,modified_time,parent_folder,download.quality,download.rendition,download.size,download.type,download.height';
const fail = (msg, status = 422, wait = 0) => Object.assign(new Error(msg), { status, wait, vimeo: true });
async function request(url, init, fetchImpl) {
  const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) {
      const after = response.headers.get('Retry-After');
      const reset = response.headers.get('X-RateLimit-Reset');
      const until = /^\d+$/.test(reset || '') ? Number(reset) * 1000 : Date.parse(reset);
      const retry =
        Number(after) || (Date.parse(after) - Date.now()) / 1000 || (until - Date.now()) / 1000 || 60;
      throw fail('Vimeo asked Stream to wait before retrying.', 429, Math.max(60000, retry * 1000));
    }
    throw fail(
      response.status === 401 ? 'Reconnect your Vimeo account.' : 'We couldn\'t get the selected videos from Vimeo.',
      response.status
    );
  }
  return readBoundedJson(response, 4 * 1024 * 1024);
}
export async function vimeoOAuth(code, redirect, env, fetchImpl = fetch) {
  const auth = Buffer.from(env.VIMEO_CLIENT_ID + ':' + env.VIMEO_CLIENT_SECRET).toString('base64');
  const result = await request(
    api + '/oauth/access_token',
    {
      method: 'POST',
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect })
    },
    fetchImpl
  );
  if (
    !/^\/users\/\d+$/.test(result.user?.uri) ||
    typeof result.access_token !== 'string' ||
    !(result.scope || '').split(/\s+/).includes('video_files')
  )
    throw fail('Vimeo did not grant video-file access.');
  return { account: result.user.uri, name: result.user.name, email: result.user.email || null, token: result.access_token };
}
function get(path, connection, fetchImpl) {
  return request(
    api + path,
    {
      headers: {
        Authorization: 'Bearer ' + connection.token,
        Accept: 'application/vnd.vimeo.*+json;version=3.4'
      }
    },
    fetchImpl
  );
}
export async function vimeoProfile(connection, fetchImpl) {
  const user = await get('/me?fields=uri,name,email', connection, fetchImpl);
  if (user.uri !== connection.account) throw fail('Reconnect Vimeo to verify this account.');
  return { name: user.name, email: user.email || null };
}
function info(video, account) {
  const id = /^\/videos\/(\d+)$/.exec(video.uri)?.[1];
  if (!id) return null;
  const downloads = (video.download || []).filter((f) =>
    ['video/mp4', 'video/quicktime', 'video/x-matroska'].includes(f.type)
  );
  const source = (f) => f.quality === 'source' || f.rendition === 'source';
  const file = downloads.find(source) || downloads.sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  const size = file?.size;
  const reason =
    video.user?.uri !== account
      ? 'Outside your owned library'
      : !file
        ? 'Download unavailable'
        : !Number.isSafeInteger(size) || size < 1
          ? 'File size unavailable'
          : size > MAX_FILE_BYTES
            ? 'Exceeds 10 GB'
            : !(video.duration > 0 && video.duration <= 14400)
              ? 'Runtime unavailable or exceeds four hours'
              : '';
  const item = {
    id,
    title: String(video.name || 'Untitled').slice(0, 160),
    description: String(video.description || '').slice(0, 1200),
    folder: String(video.parent_folder?.name || '').slice(0, 160),
    folderId: video.parent_folder?.uri || '',
    duration: video.duration,
    size: size || 0,
    original: Boolean(file && source(file)),
    height: file?.height || null,
    extension: file?.type === 'video/quicktime' ? 'mov' : file?.type === 'video/x-matroska' ? 'mkv' : 'mp4',
    reason
  };
  item.version = createHash('sha256')
    .update(JSON.stringify([video.modified_time, file?.rendition, file?.quality, size, item.extension]))
    .digest('hex');
  return { item, file };
}
export async function vimeoPage(connection, page, fetchImpl = fetch) {
  const result = await get(
    '/me/videos?per_page=100&page=' + page + '&fields=' + encodeURIComponent(fields),
    connection,
    fetchImpl
  );
  if (!Array.isArray(result.data) || (result.paging?.next && (!result.data.length || page >= 1000)))
    throw fail('We couldn\'t load your whole Vimeo library. Refresh the page to try again.');
  return {
    items: result.data.map((video) => info(video, connection.account)?.item).filter(Boolean),
    more: Boolean(result.paging?.next)
  };
}
function mediaUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/(^|\.)(vimeo\.com|vimeocdn\.com|akamaized\.net|akamaized\.com)$/.test(url.hostname)
  )
    throw fail('Vimeo returned an unsupported file host.');
  return url;
}
async function rangeBytes(link, start, end, size, fetchImpl) {
  let url = mediaUrl(link);
  for (let i = 0; i < 6; i++) {
    const r = await fetchImpl(url, {
      headers: { Range: 'bytes=' + start + '-' + end },
      redirect: 'manual',
      signal: AbortSignal.timeout(60000)
    });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      await r.body?.cancel();
      url = mediaUrl(new URL(r.headers.get('location'), url));
      continue;
    }
    if ([401, 403, 410].includes(r.status)) {
      await r.body?.cancel();
      throw fail('Vimeo file link expired.', r.status);
    }
    if (
      !(r.status === 206 && r.headers.get('content-range') === 'bytes ' + start + '-' + end + '/' + size) &&
      !(r.status === 200 && start === 0 && end === size - 1)
    ) {
      await r.body?.cancel();
      throw fail('We couldn\'t get part of the video from Vimeo. Retry the import.');
    }
    const bytes = await readBoundedBytes(r, end - start + 1);
    if (bytes.length !== end - start + 1) throw fail('Only part of the video arrived. Retry the import.');
    return bytes;
  }
  throw fail('We couldn\'t get a download link from Vimeo.');
}
export function vimeoRunner(
  store,
  { fetchImpl = fetch, uploadFetch = fetch, sourceFor = createR2Source } = {}
) {
  let running;
  const handles = new Map();
  async function step(job) {
    const { owner, id, item, lease } = job;
    const data = store.providerData(owner, 'vimeo', 'connection');
    const adapter = {
      maker: () => ({ r2: job.bucket, draft: { id, rights: job.rights } }),
      film: () => null,
      credentials: (...args) => store.credentials(...args),
      uploadCredentials: (...args) => store.uploadCredentials(...args),
      upload: (...args) => store.upload(...args),
      saveUpload: (o, d, s) => store.vimeoSavePart(o, d, lease, s, Math.min(s.size, s.parts.length * UPLOAD_PART_BYTES)),
      finishUpload: (o, d, k) => store.vimeoFinishUpload(o, d, lease, k),
      clearUpload: (...args) => store.clearUpload(...args)
    };
    const uploads = createFilmUploads(adapter, { fetchImpl: uploadFetch });
    let done = job.done;
    try {
      if (job.status === 'cancelling') {
        if (store.film(owner, id)) {
          store.vimeoRelease(id, lease, 'ready', item.size);
          return;
        }
        await uploads.discardImport(owner, id);
        store.vimeoRelease(id, lease, 'cancelled', done);
        handles.delete(id);
        return;
      }
      if (!data || data.account !== job.account)
        throw fail('Reconnect the Vimeo account that owns this video.');
      const billing = store.providerData(owner, 'cf-report', job.bucket.accountId);
      if (['missing', 'expired'].includes(billing?.payment) && !billing.custom)
        throw fail('Update the primary payment method in Cloudflare, then retry.');
      if (store.film(owner, id)) {
        store.vimeoRelease(id, lease, 'ready', item.size);
        return;
      }
      async function downloadLink(renew = false) {
        let entry = handles.get(id);
        if (!renew && entry?.until > Date.now()) return entry.link;
        const video = await get(
          '/videos/' + item.id + '?fields=' + encodeURIComponent(fields + ',download.link'),
          data,
          fetchImpl
        );
        const selected = info(video, data.account);
        if (
          !selected ||
          selected.item.reason ||
          selected.item.version !== item.version ||
          !selected.file?.link
        )
          throw fail('The Vimeo source changed or is unavailable. Review your library again.');
        entry = { link: selected.file.link, until: Date.now() + 600000 };
        handles.set(id, entry);
        return entry.link;
      }
      let upload = await uploads.start(owner, id, {
        fileId: id.slice(2),
        size: item.size,
        extension: item.extension
      });
      if (!upload.complete && (upload.nextPart - 1) * UPLOAD_PART_BYTES < item.size) {
        const start = (upload.nextPart - 1) * UPLOAD_PART_BYTES,
          end = Math.min(item.size, start + UPLOAD_PART_BYTES) - 1;
        let bytes;
        try {
          bytes = await rangeBytes(await downloadLink(), start, end, item.size, fetchImpl);
        } catch (error) {
          if (![401, 403, 410].includes(error.status)) throw error;
          bytes = await rangeBytes(await downloadLink(true), start, end, item.size, fetchImpl);
        }
        if (!store.vimeoLeaseActive(id, lease)) return;
        upload = await uploads.part(owner, id, upload.uploadId, upload.nextPart, bytes);
        done = end + 1;
      }
      if (!upload.complete && (upload.nextPart - 1) * UPLOAD_PART_BYTES >= item.size)
        upload = await uploads.complete(owner, id, upload.uploadId);
      if (upload.complete) {
        const media = await openFilm(
          sourceFor({ ...store.credentials(owner, job.bucket), objectKey: upload.objectKey }),
          { previewSeconds: 0 }
        );
        try {
          if (media.probe.size !== item.size) throw fail('Stored file size differs from the selected file.');
          await media.segment(0);
          if (!store.vimeoLeaseActive(id, lease)) return;
          store.saveFilm(
            owner,
            job.bucket,
            {
              id,
              title: item.title,
              objectKey: upload.objectKey,
              revision: media.revision,
              duration: media.duration,
              extension: media.extension,
              info: { synopsis: item.description },
              rights: job.rights,
              prices: { rent: null, buy: null },
              previewSeconds: 0,
              rentalHours: 48,
              vimeo: { id: item.id, version: item.version, original: item.original, folder: item.folder }
            },
            null,
            media.probe,
            lease
          );
        } finally {
          media.close();
        }
        handles.delete(id);
        return;
      }
      store.vimeoRelease(id, lease, 'queued', done);
    } catch (error) {
      handles.delete(id);
      if (error.status === 429) store.vimeoBackoff(job.account, error.wait);
      const retry = error.status === 429 || job.status === 'cancelling';
      store.vimeoRelease(
        id,
        lease,
        retry ? (job.status === 'cancelling' ? 'cancelling' : 'queued') : 'error',
        done,
        error.vimeo
          ? error.message
          : 'We couldn\'t finish copying or checking the video. Check the file on Vimeo and your storage connection, then retry.',
        retry ? error.wait || 60000 : 0
      );
    }
  }
  async function drain() {
    for (;;) {
      const job = store.vimeoClaim();
      if (job) {
        await step(job);
        continue;
      }
      const index = store.vimeoClaimIndex();
      if (!index) return;
      try {
        const connection = store.providerData(index.owner, 'vimeo', 'connection');
        if (connection?.account !== index.account) throw fail('Reconnect the Vimeo library.');
        const { items, more } = await vimeoPage(connection, index.page, fetchImpl);
        store.vimeoIndexPage(index.owner, index.batch, index.lease, items, more);
      } catch (error) {
        if (error.status === 429) store.vimeoBackoff(index.account, error.wait);
        store.vimeoIndexError(index.owner, index.batch, index.lease, error.status === 429);
      }
    }
  }
  return () =>
    (running ??= drain().finally(() => {
      running = undefined;
    }));
}
