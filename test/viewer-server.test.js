import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { revisionFor } from '../src/media.js';
import { createPublicFilms } from '../src/public-films.js';
import { openSetupStore } from '../src/setup-store.js';
import { makeServer } from '../src/server.js';

test('an empty screening room directs invited guests to their link', async t => {
  const service = await makeServer(null, { mode: 'live', catalog: { list: () => [] } });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const html = await (await fetch('http://127.0.0.1:' + service.address().port + '/screening')).text();
  assert.match(html, /no public films or programs.*open the link the filmmaker sent you/);
  assert.doesNotMatch(html, /Choose a title|test card|<iframe|{{screeningIntro}}/);
});

test('the public server exposes published embeds and selects checkout from the verified film record', async t => {
  const films = [
    { id: 'film-a', owner: 'Private owner A', account: 'acct_sellerA', title: 'Film <A>' },
    { id: 'film-b', owner: 'Private owner B', account: 'acct_sellerB', title: 'Film B' }
  ];
  const get = id => films.find(f => f.id === id);
  const calls = [];
  const service = await makeServer(null, {
    catalog: {
      list: () => films.map(({ id, title }) => ({ id, title })), get,
      async verify(id) { calls.push(['verify', id]); return get(id); }
    },
    checkout: {
      manualNmEnabled: true,
      async start({ offer, viewingAddress, tipPercent }) {
        calls.push(viewingAddress ? ['viewing address', offer.account, viewingAddress, tipPercent] : ['checkout', offer.account]);
        return { url: 'https://checkout.stripe.com/example' };
      },
      async status({ offer }) { calls.push(['status', offer.account]); return { status: 'pending' }; },
      async webhook(raw, signature) { calls.push(['event', raw.toString(), signature]); return { received: true }; }
    }
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const origin = 'http://127.0.0.1:' + service.address().port;
  const request = (path, options) => fetch(origin + path, options);
  const token = randomBytes(32).toString('base64url');
  const post = (path, body, from = origin) => request(path, { method: 'POST', headers: { Origin: from, 'Content-Type': 'text/plain' }, body });

  const html = await (await request('/screening')).text();
  assert.match(html, /src="\/embed\/film-a" title="Film &lt;A&gt;"/);
  assert.equal(html.match(/loading="lazy"/g)?.length, 2);
  assert.match(html, /src="\/embed\/film-b"/);
  assert.doesNotMatch(html, /acct_|Private owner/);
  for (const path of ['/setup', '/setup/stripe', '/embed/clock', '/pay/unknown', '/embed/unlisted']) {
    assert.equal((await request(path)).status, 404);
  }
  const embed = await request('/embed/film-a');
  assert.match(embed.headers.get('content-security-policy'), /frame-ancestors \*/);
  assert.match(await embed.text(), /data-manual-nm="true"/);
  assert.equal((await request('/pay/film-a')).headers.get('x-frame-options'), 'DENY');
  assert.equal((await post('/film/film-a/checkout', token, 'https://publisher.example')).status, 403);
  assert.equal((await post('/film/film-a/checkout', JSON.stringify({ account: films[1].account }))).status, 400);
  assert.equal((await post('/film/film-a/checkout', 'a'.repeat(65))).status, 413);
  assert.deepEqual(calls, []);
  assert.equal((await post('/film/film-a/checkout', token)).status, 200);
  assert.deepEqual(await (await post('/film/film-b/order', token)).json(), { status: 'pending' });
  const event = await request('/checkout/webhook', { method: 'POST', headers: { 'Stripe-Signature': 'test-signature' }, body: '  {"event":true}\n' });
  assert.deepEqual(await event.json(), { received: true });
  assert.deepEqual(calls, [['verify', 'film-a'], ['checkout', 'acct_sellerA'], ['status', 'acct_sellerB'], ['event', '  {"event":true}\n', 'test-signature']]);
  const address = { country:'US', state:'NM', line1:'1 Civic Plaza NW', city:'Albuquerque', postalCode:'87102' };
  const input = { token, tipPercent:10, viewingAddress:address };
  const submit = (path, data, from = origin) => request('/film/film-a/' + path, {
    method:'POST', headers:{ Origin:from, 'Content-Type':'application/json' }, body:JSON.stringify(data)
  });
  for (const action of ['checkout','buy']) assert.equal((await submit(action,input)).status,200);
  assert.deepEqual(calls.at(-1), ['viewing address','acct_sellerA',address,10]);
  for (const malformed of [{...input, taxCents:0}, {...input, viewingAddress:{...address, rate:0}}, {...input, tipPercent:'0'},
    {...input, viewingAddress:{...address, line1:'  '}}, {...input, viewingAddress:{...address, postalCode:'871'}}]) {
    assert.equal((await submit('checkout',malformed)).status,400);
  }
  assert.equal((await submit('checkout',input,'https://publisher.example')).status,403);
  assert.equal((await submit('order',input)).status,403);
  assert.equal((await submit('checkout',{...input, extra:'x'.repeat(2048)})).status,413);
});

test('media indexes share concurrent opens, evict only idle renders, and reject excess capacity promptly', async () => {
  const ids = Array.from({ length: 10 }, (_, i) => 'film-' + i);
  const films = new Map(ids.map(id => [id, { id, title: id, revision: 'v1', previewSeconds: 4 }]));
  const started = new Map(ids.map(id => [id, Promise.withResolvers()]));
  const gates = new Map(ids.slice(0, 8).map(id => [id, Promise.withResolvers()]));
  const opens = [], closes = [], premature = [];
  const server = await makeServer(null, { maxIndexes: 8, catalog: {
    get: id => films.get(id),
    async open(id) {
      opens.push(id);
      let rendering = 0;
      return { async preview() {
        rendering++;
        started.get(id).resolve();
        try { await gates.get(id)?.promise; return Buffer.from(id); } finally { rendering--; }
      }, close() { if (rendering) premature.push(id); closes.push(id); } };
    }
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const original = ids.slice(0, 8);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const preview = id => fetch(origin + '/film/' + id + '/preview.mp4', { signal: AbortSignal.timeout(5000) })
    .then(async response => [response.status, await response.text()]);
  const inflight = new Map(original.map(id => [id, preview(id)]));
  try {
    await Promise.all(original.map(id => started.get(id).promise));
    assert.deepEqual((await preview(ids[8]))[0], 503);
    assert.equal(opens.length, 8);
    const joined = preview(ids[0]);
    gates.get(ids[2]).resolve();
    assert.deepEqual(await inflight.get(ids[2]), [200, ids[2]]);
    assert.deepEqual(await preview(ids[8]), [200, ids[8]]);
    assert.deepEqual(closes, [ids[2]]);
    for (const id of [ids[3], ids[4]]) { gates.get(id).resolve(); await inflight.get(id); }
    assert.deepEqual(await preview(ids[3]), [200, ids[3]]);
    assert.deepEqual(await preview(ids[9]), [200, ids[9]]);
    assert.deepEqual(closes, [ids[2], ids[4]]);
    gates.get(ids[0]).resolve();
    assert.deepEqual(await joined, [200, ids[0]]);
    assert.equal(opens.filter(id => id === ids[0]).length, 1);
  } finally {
    for (const gate of gates.values()) gate.resolve();
    await Promise.allSettled(inflight.values());
    await new Promise(resolve => server.close(resolve));
  }
  assert.deepEqual(premature, []);
  assert.deepEqual(closes.sort(), opens.sort());
});

test('only playback events count views, and disabled previews and rejected events perform no storage reads', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stream-view-events-'));
  const store = openSetupStore(directory);
  const id = 'f-' + randomUUID(), owner = 'Local filmmaker', account = 'acct_Fixture';
  const bucket = { accountId: 'a'.repeat(32), jurisdiction: 'default', bucket: 'private-fixture' };
  const source = { size: 4096, revision: '"original"' }, revision = revisionFor(source);
  const prices = { rent: 99, buy: null };
  store.invite(owner);
  store.claimAccount(owner, account, 'test');
  store.saveStripe(owner, { byMode: { test: { accountId: account, creatorId: owner, mode: 'test', channel: 'hosted',
    status: 'ready', chargesEnabled: true, payoutsEnabled: true } } });
  store.saveBucket(owner, { ...bucket, accessKeyId: 'fake', secretAccessKey: 'fake' });
  store.saveFilm(owner, bucket, { id, title: 'My <film>', objectKey: 'private-original.mp4', revision, duration: 90,
    previewSeconds: 0, rights: { version: 'v1', statement: 'Confirmed', acceptedAt: new Date().toISOString() } });
  store.setFilmPublication(owner, id, true);
  let reads = 0, allowed = false;
  const authority = { async verifyGrant(grant, binding) {
    if (grant !== 'paid-grant' || binding.film !== catalog.get(id, { entitled: true }).scope || binding.revision !== revision) throw Error();
    return { access: 'rent', orderId: 'paid-order' };
  } };
  const catalog = createPublicFilms({ store, authority, env: { STRIPE_CONNECT_SECRET_KEY: 'sk_test_fixture' },
    sourceFor: () => ({ async head() { reads++; return source; } }),
    async openMedia(reader) { await reader.head(); return { revision, close() {}, async preview() { return Buffer.from('fixture'); } }; }
  });
  const server = await makeServer(null, { catalog, checkout: { accessAllowed: ({ orderId }) => allowed && orderId === 'paid-order' } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); await rm(directory, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const base = origin + '/film/' + id;
  const event = randomUUID();
  const post = (body, headers) => fetch(base + '/view', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain', ...headers }, body });
  const counts = () => { const { previews, plays } = store.dashboardFilms(owner)[0].stats; return [previews, plays]; };
  for (const options of [{}, { method: 'HEAD' }, { headers: { Range: 'bytes=0-1' } }]) {
    assert.equal((await fetch(base + '/preview.mp4', options)).status, 403);
  }
  assert.equal((await post('preview ' + event)).status, 403);
  assert.equal((await fetch(base + '/view')).status, 405);
  assert.equal((await fetch(base + '/view', { method: 'HEAD' })).status, 405);
  assert.equal((await post('paid ' + event)).status, 403);
  assert.equal((await post('paid ' + event, { Authorization: 'Bearer wrong' })).status, 403);
  const auth = { Authorization: 'Bearer paid-grant' };
  assert.equal((await post('paid ' + event, auth)).status, 403);
  assert.deepEqual(counts(), [0, 0]);
  assert.equal(reads, 0);
  store.setFilmSettings(owner, id, { previewSeconds: 4, rentalHours: 48, prices });
  assert.equal((await post('preview ' + event, { Origin: 'https://publisher.example' })).status, 403);
  assert.equal((await post('preview ' + event, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post('preview wrong')).status, 400);
  assert.equal((await post(' '.repeat(513))).status, 413);
  const published = await (await fetch(origin + '/embed/' + id)).text();
  assert.match(published, /My &lt;film&gt;/);
  assert.doesNotMatch(published, /private-original|private-fixture|Local filmmaker|acct_Fixture/);
  assert.equal(reads, 0);
  assert.equal((await fetch(base + '/preview.mp4', { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(base + '/preview.mp4', { headers: { Range: 'bytes=0-1' } })).status, 206);
  assert.deepEqual(counts(), [0, 0]);
  const mediaReads = reads;
  for (const status of await Promise.all([post('preview ' + event), post('preview ' + event)])) assert.equal(status.status, 200);
  allowed = true;
  assert.equal((await post('paid ' + event, auth)).status, 200);
  assert.equal((await post('paid ' + event, auth)).status, 200);
  assert.deepEqual(counts(), [1, 1]);
  assert.equal(reads, mediaReads);
  const order = store.reserveViewerOrder({ ...catalog.get(id), tokenHash: 'saved', platform: 'acct_Platform',
    origin, kind: 'rent', amount: 99 });
  store.bindViewerSession(order.orderId, 'cs_Fixture');
  store.setFilmPublication(owner, id, false);
  const closed = await (await fetch(origin + '/embed/' + id)).text();
  assert.match(closed, /Private screening/);
  assert.doesNotMatch(closed, /My &lt;film&gt;|private-original|Local filmmaker/);
  assert.equal((await post('preview ' + randomUUID())).status, 403);
  assert.equal((await post('paid ' + randomUUID(), auth)).status, 200);
  assert.deepEqual(counts(), [1, 2]);
  const timed = () => {
    const { timedPlays, watchSeconds } = store.dashboardFilms(owner)[0].stats;
    return [timedPlays, watchSeconds];
  };
  assert.deepEqual(timed(), [0, 0], 'older players report starts only');
  for (const body of ['paid ' + event + ' -1', 'paid ' + event + ' 86401', 'preview ' + event + ' 2']) {
    assert.equal((await post(body, auth)).status, 400);
  }
  // The last update can arrive before the start when a tab closes.
  for (const duration of [10, 0, 4, 10, 14]) assert.equal((await post('paid ' + event + ' ' + duration, auth)).status, 200);
  assert.deepEqual(counts(), [1, 2]);
  assert.deepEqual(timed(), [1, 14]);
  assert.equal((await post('paid ' + randomUUID() + ' 2', auth)).status, 200);
  assert.deepEqual(timed(), [2, 16]);
  allowed = false;
  assert.equal((await post('paid ' + event + ' 15', auth)).status, 403);
  assert.deepEqual(timed(), [2, 16]);
  assert.equal(reads, mediaReads);
});

test('only a verified purchase can stream the saved original, including a byte range or a native download', async t => {
  const original = Buffer.from('original-film');
  let originalFormat = {};
  let paid = true;
  const streamCalls = [];
  const offer = { id: 'test-film', scope: 'saved/test', revision: 'r1', prices: { rent: 99, buy: 299 }, title: 'My film', authority: {
    async exchange(receipt) {
      if (receipt !== 'purchase-receipt') throw Error();
      return { grant: 'purchase-grant' };
    },
    async verifyDownloadGrant(grant) {
      if (grant !== 'purchase-grant') throw Error();
      return { orderId: 'buy-1' };
    }
  } };
  const starts = [];
  const server = await makeServer(null, {
    catalog: {
      get: id => id === offer.id && offer, verify: async () => offer,
      async download(id, grant) {
        assert.equal(id, offer.id);
        assert.equal(grant, 'purchase-grant');
        return { ...originalFormat, size: original.length, title: 'Film\r\nÉ', async *stream(from, end) {
          streamCalls.push([from, end]);
          yield original.subarray(from, end);
        } };
      }
    },
    checkout: {
      async start({ kind }) { starts.push(kind); return { status: 'pending' }; },
      verifyPlayback: request => request.offer === offer && request.orderId === 'buy-1' && request.kind === 'buy' && paid,
      accessAllowed:({offer:film,orderId,kind})=>film===offer && orderId==='buy-1' && kind==='buy' && paid,
      async verifyPurchase(input) {
        assert.equal(input.offer, offer);
        assert.equal(input.orderId, 'buy-1');
        return paid;
      }
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const prefix = origin + '/film/test-film/';
  const url = prefix + 'download';
  const auth = { Authorization: 'Bearer purchase-grant' };
  const token = randomBytes(32).toString('base64url');
  for (const action of ['checkout', 'buy']) {
    const response = await fetch(prefix + action, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'text/plain' }, body: token });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(starts, ['rent', 'buy']);
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { Authorization: 'Bearer rental-grant' } })).status, 403);
  paid = false;
  assert.equal((await fetch(url, { headers: auth })).status, 403);
  paid = true;
  const head = await fetch(url, { method: 'HEAD', headers: auth });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(original.length));
  for (const [extension, contentType] of [['mov', 'video/quicktime'], ['mkv', 'video/x-matroska']]) {
    originalFormat = { extension, contentType };
    const response = await fetch(url, { method: 'HEAD', headers: auth });
    assert.equal(response.headers.get('content-type'), contentType);
    assert.ok(response.headers.get('content-disposition').endsWith('.' + extension));
  }
  originalFormat = {};
  assert.equal((await fetch(url, { headers: { ...auth, Range: 'bytes=15-21' } })).status, 416);
  assert.deepEqual(streamCalls, []);
  const range = await fetch(url, { headers: { ...auth, Range: 'bytes=1-3' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 1-3/' + original.length);
  assert.equal(await range.text(), 'rig');
  const body = new URLSearchParams({ receipt: 'purchase-receipt' });
  const crossSite = await fetch(url, { method: 'POST', headers: { Origin: 'https://publisher.example' }, body });
  assert.equal(crossSite.status, 403);
  const download = await fetch(url, { method: 'POST', headers: { Origin: origin }, body });
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /attachment;.*filename\*=UTF-8''Film%C3%89.mp4/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), original);
  assert.deepEqual(streamCalls, [[1, 4], [0, original.length]]);
});

test('a download already in progress closes before its next chunk after revocation',async t=>{
  let allowed=true;
  const resume=Promise.withResolvers();
  const offer={id:'film',scope:'saved/film',revision:'r1',title:'Film',
    authority:{async verifyDownloadGrant(){return {orderId:'paid'};}}};
  const server=await makeServer(null,{
    checkout:{verifyPurchase:async()=>allowed,accessAllowed:()=>allowed},
    catalog:{get:()=>offer,async download(){return {size:10,title:'Film',async *stream(){
      yield Buffer.from('first'); await resume.promise; yield Buffer.from('final');
    }};}}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port+'/film/film/download';
  const response=await fetch(url,{headers:{Authorization:'Bearer grant'}});
  const reader=response.body.getReader();
  try {
    assert.equal(Buffer.from((await reader.read()).value).toString(),'first');
    allowed=false;
  } finally {resume.resolve();}
  await assert.rejects(reader.read());
});

test('public subtitles follow the preview cutoff and paid renditions follow the current film grant', async t => {
  const tracks = [
    { id: 's2', language: 'en', label: 'English', kind: 'subtitles', format: 'text', source: 'private-location' },
    { id: 's3', language: 'fr', label: 'Français', kind: 'subtitles', format: 'bitmap' }
  ];
  const sidecar = {id:'u-11111111-1111-4111-8111-111111111111',kind:'captions',language:'en',label:'English SDH',format:'text'};
  const sidecarText = 'WEBVTT\n\n00:00:08.000 --> 00:00:15.000\nA crossing cue\n\n00:00:16.000 --> 00:00:18.000\nPaid dialogue\n';
  let allowed = true, published = true, opens = 0;
  const reads = [];
  const film = { subtitleTracks: tracks, uploadedSubtitles:{list:()=>[sidecar], read:id=>id===sidecar.id ? sidecarText : null}, segments: [{ duration: 2 }], close() {},
    async preview(end, { subtitleId }) { reads.push(['preview', end, subtitleId]); return Buffer.from('private preview'); },
    async segment(index, { subtitleId }) { reads.push(['full', index, subtitleId]); return Buffer.from('private video'); },
    async subtitles(id, { end }) { return end ? 'WEBVTT\n\npreview ' + end : 'WEBVTT\n\nfull dialogue'; } };
  const spec = { id: 'captions', scope: 'seller/captions', revision: 'r1', previewSeconds: 10,
    authority: {
      async verifyGrant(grant, scope) {
        if (grant !== 'granted' || scope.film !== 'seller/captions' || scope.revision !== 'r1') throw Error();
        return { access: 'rent', expiresAt: Date.now() / 1000 + 60, orderId: 'order' };
      },
      async keyForGrant() { return Buffer.alloc(16); }
    } };
  const catalog = { get: (id, { entitled } = {}) => id === spec.id && (published || entitled) && spec,
    async open() { opens++; return film; } };
  const server = await makeServer(null, { catalog, checkout: { accessAllowed: () => allowed } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/film/captions/';
  const get = (path, token) => fetch(base + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  assert.equal((await get('play/subtitles/s2.vtt')).status, 403);
  assert.equal((await get('play/subtitles', 'other-film')).status, 403);
  assert.equal(opens, 0);
  const listed = await (await get('preview/subtitles')).json();
  assert.deepEqual(listed.map(t => [t.id, t.format]), [['s2', 'text'], ['s3', 'bitmap'],[sidecar.id,'text']]);
  assert.equal(listed[0].source, undefined);
  const uploadedPath = '/subtitles/'+sidecar.id+'.vtt';
  const uploadedPreview = await (await get('preview'+uploadedPath)).text();
  assert.match(uploadedPreview,/00:00:10.000\nA crossing cue/);
  assert.doesNotMatch(uploadedPreview,/Paid dialogue/);
  assert.equal((await get('play'+uploadedPath)).status,403);
  assert.equal(await (await get('play'+uploadedPath,'granted')).text(),sidecarText);
  const clipped = await get('preview/subtitles/s2.vtt');
  assert.match(clipped.headers.get('content-type'), /text\/vtt/);
  assert.equal(await clipped.text(), 'WEBVTT\n\npreview 10');
  assert.equal((await get('preview/subtitles/s3.vtt')).status, 404);
  assert.equal((await get('preview.mp4?subtitle=s2')).status, 404);
  assert.equal((await get('preview.mp4?subtitle=s3')).status, 200);
  assert.deepEqual(reads.pop(), ['preview', 10, 's3']);
  assert.equal((await get('play/0.ts?subtitle=s3')).status, 403);
  assert.match(await (await get('play/index.m3u8?subtitle=s3', 'granted')).text(), /0\.ts\?subtitle=s3/);
  assert.equal((await get('play/0.ts?subtitle=s3', 'granted')).status, 200);
  assert.deepEqual(reads.pop(), ['full', 0, 's3']);
  spec.previewSeconds = 0;
  assert.equal((await get('preview/subtitles/s2.vtt')).status, 403);
  assert.equal((await get('preview.mp4?subtitle=s3')).status, 403);
  published = false;
  assert.equal((await get('preview/subtitles')).status, 404);
  assert.equal(await (await get('play/subtitles/s2.vtt', 'granted')).text(), 'WEBVTT\n\nfull dialogue');
  allowed = false;
  assert.equal((await get('play/subtitles/s2.vtt', 'granted')).status, 403);
  allowed = true;
  spec.revision = 'r2';
  assert.equal((await get('play/subtitles/s2.vtt', 'granted')).status, 403);
});

test('oEmbed discovery exposes only published player URLs, display choices and public metadata', async t => {
  const film = { id: 'movie', title: 'A "film" <&>', owner: 'Private Owner', info: { synopsis: 'Show this' } };
  const program = { id: 'lineup', title: 'Shorts', type: 'program', revision: 'hidden-revision',
    lineup: [{ id: film.id, title: film.title, duration: 20, size: 5000 }] };
  let published = true;
  const service = await makeServer(null, { catalog: {
    get: (id, { entitled }) => (published || entitled) && [film, program].find(item => item.id === id)
  } });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const origin = 'http://127.0.0.1:' + service.address().port;
  const url = origin + '/embed/movie?poster=marquee&show=synopsis';
  const endpoint = value => origin + '/oembed?url=' + encodeURIComponent(value);
  const discovery = async player => {
    const html = await (await fetch(player)).text();
    const link = html.match(/type="application\/json\+oembed" href="([^"]+)"/)?.[1].replaceAll('&amp;', '&');
    const fallback = html.match(/id="player-fallback"[^>]*>[^<]*<input readonly type="url" value="([^"]+)"/)?.[1];
    assert.equal(fallback, link && player.replaceAll('&', '&amp;'));
    return link;
  };
  const link = await discovery(url);
  assert.equal(new URL(link).searchParams.get('url'), url);
  const response = await fetch(link);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const data = await response.json();
  assert.deepEqual([data.version, data.type, data.title, data.width, data.height], ['1.0', 'video', film.title, 640, 658]);
  assert.ok(data.html.includes(url.replace('&', '&amp;')));
  assert.match(data.html, /min-height:500px;max-height:658px/);
  assert.match(data.html, /title="A &quot;film&quot; &lt;&amp;&gt;"/);
  assert.doesNotMatch(JSON.stringify(data), /Private Owner|Show this|hidden-revision/);
  const lineup = await discovery(origin + '/embed/lineup?poster=broadside&show=none');
  const small = await (await fetch(lineup + '&maxwidth=320&maxheight=120')).json();
  assert.deepEqual([small.width, small.height, small.title], [320, 120, program.title]);
  assert.match(small.html, /max-width:320px.*min-height:120px;max-height:120px/);
  assert.doesNotMatch(JSON.stringify(small), /hidden-revision|movie|film"/);
  assert.equal((await fetch(link, { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(link, { method: 'POST' })).status, 405);
  assert.equal((await fetch(endpoint(url) + '&format=xml')).status, 501);
  for (const extra of ['&maxwidth=0', '&maxheight=-2', '&maxwidth=auto', '&url=x']) {
    assert.equal((await fetch(link + extra)).status, 400);
  }
  for (const invalid of ['https://other.example/embed/movie', origin + '/s/private', origin + '/embed/unknown',
    url + '#attempt=private', url + '&show=credits', url + '&order=private', origin + '/embed/movie?poster=private',
    origin.replace('://', '://user@') + '/embed/movie']) {
    assert.equal((await fetch(endpoint(invalid))).status, 404);
  }
  assert.equal(await discovery(url + '&order=private'), undefined);
  published = false;
  assert.equal(await discovery(url), undefined);
  assert.equal((await fetch(link)).status, 404);
  assert.equal((await fetch(lineup)).status, 404);
});

test('social previews keep display choices, drop campaign parameters and stop at unpublication', async t => {
  const { default: sharp } = await import('sharp');
  const poster = await sharp({ create: { width: 100, height: 70, channels: 3, background: 'tomato' } }).jpeg().toBuffer();
  const films = new Map([
    ['feature', { id: 'feature', title: 'A "film" & <test>', info: { synopsis: 'Selected summary' }, thumbnail: 'test' }],
    ['shorts', { id: 'shorts', title: 'The lineup', type: 'program', lineup: [] }]
  ]);
  const catalog = {
    get: (id, { entitled }) => films.get(id) || (entitled && { id, title: 'Retired' }),
    poster: async () => poster
  };
  const service = await makeServer(null, { catalog });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const origin = 'http://127.0.0.1:' + service.address().port;
  for (const id of films.keys()) {
    const url = origin + '/embed/' + id;
    const campaign = url + '?show=synopsis&poster=broadside&fbclid=private&utm_source=private';
    const html = await (await fetch(campaign)).text();
    assert.match(html, /class="stream-share" hidden/);
    assert.equal(html.includes('data-poster-image'), id === 'feature', 'Only draw a public poster if one exists');
    assert.ok(html.includes('property="og:url" content="' + url + '?show=synopsis&amp;poster=broadside"'));
    assert.doesNotMatch(html, /fbclid|utm_source/);
    if (id === 'feature') {
      assert.match(html, /property="og:description" content="Selected summary"/);
      assert.doesNotMatch(await (await fetch(url)).text(), /Selected summary/);
    }
    const embed = await (await fetch(origin + '/oembed?url=' + encodeURIComponent(campaign))).json();
    assert.doesNotMatch(embed.html, /fbclid|utm_source/);
    assert.equal(embed.thumbnail_url, url + '/card.jpg');
    const image = await fetch(embed.thumbnail_url);
    assert.equal(image.status, 200);
    const meta = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 1200, 630]);
    for (const extra of ['?token=guest','?order=private&utm_source=a','?show=credits&show=synopsis']) {
      assert.doesNotMatch(await (await fetch(url + extra)).text(), /stream-share|og:image|application\/json\+oembed/);
    }
    if (id === 'feature') {
      // Withdraw the film while the poster is in flight.
      catalog.poster = async () => { films.delete(id); return poster; };
      assert.equal((await fetch(embed.thumbnail_url)).status, 404);
    }
    films.delete(id);
    assert.equal((await fetch(embed.thumbnail_url)).status, 404);
    assert.doesNotMatch(await (await fetch(url)).text(), /stream-share|og:image|application\/json\+oembed|Retired/);
  }
});

test('viewer crawlers can request public embeds and oEmbed while other paths stay excluded', async () => {
  const { publicViewerBasics } = await import('../worker/viewer-basics.js');
  const rules = publicViewerBasics(new Request('https://watch.streamyourfilm.com/robots.txt'));
  assert.equal(await rules.text(), 'User-agent: *\nAllow: /embed/\nAllow: /oembed?\nDisallow: /\n');
});
