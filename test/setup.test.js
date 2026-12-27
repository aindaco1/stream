import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openSetupStore } from '../src/setup-store.js';
import { createSetup } from '../src/setup.js';
import { couponPanel } from '../src/coupons.js';
import { makeServer } from '../src/server.js';
import { checkR2Bucket, createFileSource } from '../src/source.js';

const config = { accountId: 'c'.repeat(32), bucket: 'private-tests', jurisdiction: 'default',
  accessKeyId: 'example-id', secretAccessKey: 'example-secret-never-render', privateConfirmed: 'yes' };

test('coupon editors show reserved uses, unavailable titles and inclusive UTC expiration', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 12, 23, 59) });
  const coupon = {
    id: 'code-1', version: 2, code: 'FESTIVAL', type: 'percent', value: 1500, kind: 'both',
    titleId: 'film', ends: '2026-12-12', maxUses: 20, uses: 12
  };
  const render = overrides => couponPanel('token', {
    titles: [{ id: 'film', title: 'Film & credits' }], coupons: [{ ...coupon, ...overrides }]
  });
  const active = render();
  assert.match(active, /12 of 20 used or reserved/);
  assert.match(active, /value="12" max="20"/);
  assert.match(active, /selected>Film &amp; credits/);
  assert.doesNotMatch(active, /Expired|Limit reached|Title unavailable/);
  const capped = render({ maxUses: 10 });
  assert.match(capped, /Limit reached/);
  assert.match(capped, /12 of 10 used or reserved/);
  assert.match(capped, /value="10" max="10"/);
  const unlimited = render({ maxUses: null, titleId: 'missing' });
  assert.match(unlimited, /Title unavailable/);
  assert.match(unlimited, /12 used or reserved/);
  assert.doesNotMatch(unlimited, /<progress/);
  t.mock.timers.tick(60000);
  assert.match(render(), /Expired/);
});

test('a signed bucket HEAD uses the selected jurisdiction without enumerating films', async () => {
  for (const jurisdiction of ['eu', 'us', 'fedramp', 'default']) {
    await checkR2Bucket({ ...config, jurisdiction }, async req => {
      const suffix = jurisdiction === 'default' ? '' : '.' + jurisdiction;
      assert.equal(req.url, 'https://' + config.accountId + suffix + '.r2.cloudflarestorage.com/private-tests');
      assert.equal(req.method, 'HEAD');
      assert.equal(req.redirect, 'error');
      assert.ok(req.headers.has('authorization'));
      return new Response(null);
    });
  }
  await assert.rejects(checkR2Bucket(config, async () => new Response(null, { status: 403 })), /unavailable/);
});

test('filmmaker invitations, verified keys and account ownership survive reopening the store', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'stream-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let store = openSetupStore(dir);
  t.after(() => store.close());
  const a = store.invite('Ada');
  const b = store.invite('Ben');
  const session = store.signIn(a);
  assert.equal(store.signIn(a), undefined);
  assert.equal(store.session(session).owner, 'Ada');
  store.saveBucket('Ada', config);
  assert.equal(store.claimAccount('Ada', 'account-test', 'test'), true);
  assert.equal(store.claimAccount('Ben', 'account-test', 'test'), false);
  assert.ok(store.signIn(b));
  store.close();
  store = openSetupStore(dir);
  assert.equal(store.session(session).owner, 'Ada');
  assert.equal(store.credentials('Ada', config).secretAccessKey, config.secretAccessKey);
  assert.throws(() => store.credentials('Ben', config));
  assert.equal((await stat(join(dir, 'credential.key'))).mode & 0o777, 0o600);
  for (const name of await readdir(dir)) {
    const bytes = await readFile(join(dir, name));
    assert.ok(!bytes.includes(config.secretAccessKey) && !bytes.includes(session) && !bytes.includes(a));
  }
  store.signOut(session);
  assert.ok(!store.session(session));
});

test('guided setup carries an authenticated filmmaker from empty storage to private preview and a fresh rights gate', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'stream-wizard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'film.mp4');
  execFileSync(process.execPath, ['scripts/fixture.js', file], { stdio: 'pipe' });
  const reads = [], listings = [];
  const setup = await createSetup({
    uploadFetch: async request => {
      listings.push(new URL(request.url).pathname);
      return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>Projects%2FMy%20Film.mp4</Key><Size>4321</Size></Contents><Contents><Key>Projects%2FOld%20cut.final-v2</Key><Size>4567</Size></Contents></ListBucketResult>');
    },
    directory: join(dir, 'state'), env: {},
    checkBucket: async settings => { if (settings.secretAccessKey !== config.secretAccessKey) throw Error(); },
    sourceFor: settings => {
      reads.push([settings.bucket, settings.objectKey]);
      if (!['Projects/My Film.mp4', 'Projects/Old cut.final-v2'].includes(settings.objectKey)) throw Error();
      return createFileSource(file);
    }
  });
  const server = await makeServer(() => { throw Error('unexpected public film access'); }, { setup });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const form = (path, fields, cookie = '') => fetch(origin + path, { redirect: 'manual', method: 'POST',
    headers: { Origin: origin, Cookie: cookie }, body: new URLSearchParams(fields) });
  async function login(owner) {
    const code = setup.store.invite(owner);
    const resp = await form('/setup/sign-in', { code });
    assert.equal(resp.status, 303);
    const cookie = resp.headers.get('set-cookie').split(';')[0];
    const page = await fetch(origin + '/setup', { headers: { Cookie: cookie } });
    const markup = await page.text();
    const csrf = markup.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf);
    return { cookie, csrf };
  }
  const { cookie, csrf } = await login('Ada');
  const submit = (route, body) => form('/setup/' + route, { csrf, ...body }, cookie);
  const get = (path, extra = {}) => fetch(origin + path, { headers: { Cookie: cookie, ...extra } });
  let id = setup.store.maker('Ada').draft.id;
  const film = { draftId: id, title: 'The Screening', objectKey: 'Projects/My Film.mp4' };
  assert.equal((await form('/setup/r2', config, cookie)).status, 403);
  assert.equal((await submit('r2', { ...config, privateConfirmed: '' })).status, 400);
  const failed = await submit('r2', { ...config, secretAccessKey: 'incorrect-test-key' });
  assert.equal(failed.status, 422);
  assert.doesNotMatch(await failed.text(), /incorrect-test-key/);
  assert.equal((await submit('r2', config)).status, 303);
  const pick = (action, {sessionCookie=cookie, csrfToken=csrf, draftId=id, activeBucket=config.accountId+'/default/'+config.bucket, values={}} = {}) =>
    fetch(origin + '/setup/bucket/' + action, {method:'POST', headers:{Origin:origin, Cookie:sessionCookie,
      'X-Stream-CSRF':csrfToken,'X-Draft-Id':draftId,'X-Active-Bucket':activeBucket},body:new URLSearchParams(values)});
  assert.equal((await pick('files')).status,403);
  assert.equal((await pick('preview',{values:{key:film.objectKey}})).status,403);
  assert.deepEqual(listings,[]);
  assert.equal((await submit('film', film)).status, 403);
  assert.equal(reads.length, 0);
  assert.doesNotMatch(await (await get('/setup/dashboard/new')).text(), /Use an existing file/);
  assert.equal((await submit('rights', { draftId: id, rightsAccepted: 'yes' })).status, 303);
  assert.equal((await pick('files',{csrfToken:'bad-token'})).status,403);
  assert.equal((await pick('files',{sessionCookie:''})).status,401);
  const otherSession = await login('Another filmmaker');
  assert.equal((await pick('files',{sessionCookie:otherSession.cookie,csrfToken:otherSession.csrf})).status,409);
  assert.equal((await pick('files',{activeBucket:'another-bucket'})).status,409);
  assert.deepEqual(listings,[]);
  const listed = await pick('files');
  assert.equal(listed.status,200);
  assert.deepEqual(await listed.json(),{files:[{key:'Projects/My Film.mp4',bytes:4321}],next:null});
  const all = await pick('files',{values:{all:'yes'}});
  assert.equal((await all.json()).files[1].key,'Projects/Old cut.final-v2');
  assert.deepEqual(listings,['/'+config.bucket,'/'+config.bucket]);
  assert.equal((await pick('preview',{values:{key:'../invalid.mp4'}})).status,400);
  assert.match(await (await get('/setup/dashboard/new')).text(), /Use an existing file/);
  assert.equal((await submit('film', { draftId: id, title: 'Working title', intent: 'save' })).status, 200);
  assert.equal(setup.store.maker('Ada').draft.title, 'Working title');
  assert.equal(reads.length, 0);
  const unusual = await pick('preview',{values:{key:'Projects/Old cut.final-v2'}});
  assert.equal(unusual.status,200);
  assert.equal(unusual.headers.get('content-type'),'video/mp4');
  assert.ok((await unusual.arrayBuffer()).byteLength > 0);
  assert.equal((await submit('film', { ...film, objectKey: 'Missing.mp4' })).status, 422);
  assert.equal((await submit('film', film)).status, 303);
  assert.equal((await submit('film', film)).status, 303);
  assert.equal(setup.store.films('Ada').length, 1);
  const original = setup.store.film('Ada', id);
  assert.ok(original.rights.acceptedAt);
  assert.deepEqual(original.prices, { rent: 99, buy: null });
  assert.match(await (await get('/setup/dashboard?tab=price&film=' + id)).text(), /Edit prices and playback for The Screening/);
  const pricing = { filmId: id, rentPrice: '', buyPrice: '2.99' };
  assert.equal((await submit('film/prices', { ...pricing, buyPrice: '0.49' })).status, 422);
  assert.equal((await submit('film/prices', { ...pricing, buyPrice: '2.999' })).status, 422);
  assert.equal((await form('/setup/film/prices', pricing, cookie)).status, 403);
  const originalReads = reads.length;
  assert.equal((await submit('film/prices', pricing)).status, 303);
  assert.equal(reads.length, originalReads);
  assert.deepEqual(setup.store.film('Ada', id), { ...original, prices: { rent: null, buy: 299 } });
  const preview = '/setup/preview/' + id;
  const clip = await get(preview + '/clip.mp4', { Range: 'bytes=0-31' });
  assert.equal(clip.status, 206);
  assert.equal((await clip.arrayBuffer()).byteLength, 32);
  const other = await login('Ben');
  const code = {action:'save',code:'SCHOOL',type:'percent',value:'25',titleId:id,kind:'buy',maxUses:'2',ends:'2099-02-10'};
  assert.equal((await submit('coupons',code)).headers.get('location'),'/setup/settings?section=coupons#coupons');
  assert.doesNotMatch(await (await get('/setup/settings')).text(),/SCHOOL/);
  assert.match(await (await get('/setup/settings?section=coupons')).text(),/SCHOOL/);
  const coupon = setup.store.couponSettings('Ada').coupons[0];
  assert.equal((await form('/setup/coupons',{...code,id:coupon.id,version:1,csrf:other.csrf},other.cookie)).status,422);
  assert.equal((await submit('coupons',{...code,id:coupon.id,version:1,value:'100'})).status,303);
  assert.equal((await submit('coupons',{action:'delete',id:coupon.id,version:1})).status,422);
  assert.equal((await submit('coupons',{action:'delete',id:coupon.id,version:2})).status,303);
  assert.equal(setup.store.couponSettings('Ada').coupons.length,0);

  const subtitles = '/setup/subtitles/'+id;
  const cues = '1\r\n00:00:01,200 --> 00:00:11,000\r\n<i>Hello</i>\r\n\r\n2\r\n00:00:12,000 --> 00:00:14,000\r\nLate dialogue';
  const upload = (overrides={},name='captions.srt',content=cues,as=cookie) => {
    const data = new FormData();
    for (const [key,value] of Object.entries({action:'save',track:'',revision:original.revision,language:'en',
      label:'English',kind:'subtitles',csrf,...overrides})) data.set(key,value);
    data.set('file',new Blob([content]),name);
    return fetch(origin+subtitles,{method:'POST',headers:{Origin:origin,Cookie:as},body:data,redirect:'manual'});
  };
  assert.equal((await upload({csrf:'wrong'})).status,403);
  assert.equal((await upload({csrf:other.csrf},'captions.srt',cues,other.cookie)).status,404);
  assert.equal((await upload({},'captions.vtt')).status,422);
  assert.equal((await upload({},'broken.srt','bad cue')).status,422);
  assert.equal((await upload({revision:'older'})).status,409);
  const added = await upload();
  assert.equal(added.status,303);
  assert.equal(added.headers.get('location'), '/setup/dashboard?film=' + id + '&tab=details#subtitles-' + id);
  assert.equal((await upload({label:'English SDH',kind:'captions'})).status,303);
  const list = () => setup.store.subtitleList('Ada',id,original.revision);
  const [dialogue,sdh] = list();
  assert.equal(sdh.kind,'captions');
  const inlineSubtitles = await (await get(subtitles)).text();
  assert.match(inlineSubtitles, /<h3 [^>]*data-field-help="[^"]*512 KiB[^"]*">SRT subtitles<\/h3>/);
  assert.match(inlineSubtitles, /English SDH/);
  assert.match(await (await get(preview)).text(),/kind="captions"/);
  const clipped = await (await get(preview+'/'+sdh.id+'.vtt')).text();
  assert.match(clipped,/Hello/);
  assert.doesNotMatch(clipped,/Late dialogue|<i>/);
  assert.equal((await upload({track:dialogue.id})).status,303);
  assert.equal((await upload({track:dialogue.id})).status,409);
  assert.equal((await get(preview+'/'+dialogue.id+'.vtt')).status,404);
  assert.equal((await upload({action:'remove',track:sdh.id})).status,303);
  assert.equal(list().length,1);
  const before = list()[0];
  const edited = { ...before, label:'Español', language:'es' };
  async function saveTracks(originalIds, rows) {
    const data = new FormData();
    for (const [key, value] of Object.entries({action:'save-list', csrf, revision:original.revision, originalTracks:JSON.stringify(originalIds)})) data.set(key, value);
    for (const row of rows) {
      data.append('track', row.id || '');
      for (const name of ['label', 'language', 'kind']) data.append(name, row[name]);
      data.append('file', new Blob([row.content || '']), row.content ? 'new.srt' : '');
    }
    return fetch(origin + subtitles, {method:'POST', headers:{Origin:origin, Cookie:cookie, Accept:'application/json'}, body:data});
  }
  const fresh = {label:'French', language:'fr', kind:'captions', content:cues};
  const oldText = setup.store.subtitleFile('Ada',id,original.revision,before.id);
  assert.equal((await saveTracks([before.id], [edited, {...fresh, content:'bad cues'}])).status, 422);
  assert.deepEqual(list(), [before]);
  const changed = await saveTracks([before.id], [edited, fresh]);
  assert.equal(changed.status, 200);
  const {tracks} = await changed.json();
  assert.equal(tracks.length, 2);
  assert.equal(setup.store.subtitleFile('Ada',id,original.revision,tracks[0].id), oldText);
  assert.equal((await saveTracks([before.id], [])).status, 409);
  assert.equal(list().length, 2);
  const ids = tracks.map(track => track.id);
  const reversed = [...ids].reverse();
  assert.equal((await saveTracks(ids, [...tracks].reverse())).status, 200);
  assert.deepEqual(list().map(track => track.id), reversed);
  assert.deepEqual(setup.store.dashboardFilms('Ada', [], { includeSubtitles: true }).find(f => f.id === id)
    .subtitleTracks.map(track => track.id), reversed);
  assert.deepEqual(setup.store.programSubtitleTracks('Ada', [{ filmId: id }]).get(id).map(track => track.id), reversed);
  const orderedPreview = await (await get(preview)).text();
  assert.ok(orderedPreview.includes(reversed[0]) && orderedPreview.indexOf(reversed[0]) < orderedPreview.indexOf(reversed[1]));
  assert.equal(setup.store.subtitleFile('Ada',id,original.revision,tracks[0].id), oldText);
  assert.equal((await saveTracks(ids, [])).status, 409, 'reject a stale order even when IDs are unchanged');
  const removed = await saveTracks(reversed, [tracks[1]]);
  assert.equal(removed.status, 200);
  assert.equal(list().length, 1);
  assert.equal(list()[0].id, tracks[1].id);
  const replaced = await saveTracks([tracks[1].id], [{ ...tracks[1], content:cues.replace('Hello', 'Bonjour') }]);
  assert.equal(replaced.status, 200);
  assert.match(setup.store.subtitleFile('Ada', id, original.revision, list()[0].id), /Bonjour/);
  assert.equal((await form('/setup/film/prices', { ...pricing, csrf: other.csrf }, other.cookie)).status, 404);
  assert.equal((await fetch(origin + preview, { headers: { Cookie: other.cookie } })).status, 404);
  assert.equal((await fetch(origin + preview + '/clip.mp4')).status, 401);
  const replace = await submit('r2', { ...config, bucket: 'future-films' });
  assert.equal(replace.status, 303);
  const staleKey = await submit('r2/uploads', {
    bucketUrl: `https://dash.cloudflare.com/${config.accountId}/r2/default/buckets/${config.bucket}`,
    storageAccess: 'uploads', privateConfirmed: 'yes', uploadConsent: 'yes', tokenValue: 'obsolete'
  });
  assert.equal(staleKey.status, 409);
  assert.equal(setup.store.maker('Ada').r2.bucket, 'future-films');
  assert.equal((await get(preview + '/clip.mp4')).status, 200);
  assert.deepEqual(reads.at(-1), [config.bucket, film.objectKey]);
  assert.equal((await submit('next', { draftId: id })).status, 303);
  assert.equal((await submit('rights', { draftId: id, rightsAccepted: 'yes' })).status, 409);
  id = setup.store.maker('Ada').draft.id;
  assert.equal((await submit('film', { ...film, draftId: id })).status, 403);
  assert.equal((await submit('film/prices', { ...pricing, rentPrice: '1.25', buyPrice: '' })).status, 303);
  assert.deepEqual(setup.store.film('Ada', pricing.filmId).prices, { rent: 125, buy: null });
  assert.equal((await submit('rights', { draftId: id, rightsAccepted: 'yes' })).status, 303);
  const updated = { ...film, draftId: id, title: 'Another film', rentPrice: '1.49', buyPrice: '4.99' };
  assert.equal((await submit('film', { ...updated, intent: 'save' })).status, 200);
  assert.match(await (await get('/setup/dashboard/new')).text(), /name="buyPrice"[^>]*value="4\.99"/);
  assert.equal((await submit('film', updated)).status, 303);
  assert.deepEqual(setup.store.film('Ada', id).prices, { rent: 149, buy: 499 });
  assert.match(await (await get('/setup/dashboard?tab=price&film=' + pricing.filmId)).text(), /Edit prices and playback for The Screening/);
  assert.equal((await submit('sign-out', {})).status, 303);
  assert.equal((await get(preview)).status, 401);
});

test('subtitle suggestions work without scripts and keep custom codes and labels', async () => {
  const { subtitleEditor } = await import('../src/subtitle-editor.js');
  const film = { id: 'festival', revision: 1 };
  const track = { id: 'one', language: 'cy-GB', label: 'Cymraeg', kind: 'captions' };
  for (const program of [undefined, 'shorts']) {
    const html = subtitleEditor(film, 'csrf', [track], program, 'Shorts');
    const list = html.match(/<datalist id="([^"]+)"/)?.[1];
    assert.equal(list, 'subtitles-' + (program ? 'shorts-' : '') + 'festival-languages');
    assert.equal(html.split('list="' + list + '"').length - 1, 3);
    assert.match(html, /value="es-MX" label="Spanish \(Mexico\)"/);
    assert.match(html, /name="language"[^>]+value="cy-GB"/);
    assert.match(html, /name="label"[^>]+value="Cymraeg"/);
    assert.match(html, /value="captions" selected/);
  }
});
