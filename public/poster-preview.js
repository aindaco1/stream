import { centerFrame, cropRect } from './thumbnail-frame.js';

function mountPoster(frame) {
  const form = frame.closest('.poster-workspace').querySelector('[data-poster-form]');
  const fields = form.elements;
  const saved = JSON.parse(frame.dataset.preview);
  const library = saved.films && new Map(saved.films.map(film => [film.id, film]));
  const thumbnail = document.getElementById('thumbnail-' + frame.dataset.item);
  const savedImage = thumbnail?.querySelector('.thumbnail-poster');
  let still, sourceDuration, imageGeneration = 0;

  function lineup() {
    function member(id, role, title) {
      const film = library.get(id);
      return film ? [{...film, role, title: title?.trim() || film.title}] : [];
    }
    return [
      ...member(fields.opening.value, 'opening', fields.openingTitle.value),
      ...Array.from(form.querySelectorAll('[data-slot="films"] li')).flatMap(row => member(row.dataset.id, 'film')),
      ...member(fields.closing.value, 'closing', fields.closingTitle.value)
    ];
  }
  function update() {
    const title = (fields.title ? fields.title.value.trim() : saved.title) || (library ? 'Untitled program' : 'Untitled film');
    const program = library && {title, curator: fields.curator.value.trim(), lineup: lineup()};
    const credits = Array.from(form.querySelectorAll('.credit-row'), row => ({
      role: row.querySelector('[name=creditRole]').value.trim(), name: row.querySelector('[name=creditName]').value.trim()
    })).filter(credit => credit.name || credit.role);
    const firstFilm = program?.lineup.find(item => item.role === 'film');
    const artwork = still || (savedImage ? savedImage.getAttribute('src') : saved.artwork) || firstFilm?.artwork;
    const previewFilmId = library ? fields.previewFilmId.value || firstFilm?.id : saved.duration && frame.dataset.item;
    const clipUrl = previewFilmId ? '/setup/preview/' + encodeURIComponent(previewFilmId) + '/clip.mp4' : undefined;
    const info = {byline: fields.byline?.value.trim(), synopsis: fields.synopsis?.value.trim(),
      message: fields.message?.value.trim(), credits: credits.length ? credits : undefined};
    const draft = {title, info, program, artwork, clipUrl, style: fields.posterTemplate.value, duration: sourceDuration ?? saved.duration,
      previewSeconds: Number(fields.previewSeconds?.value ?? saved.previewSeconds ?? 10), prices: saved.prices,
      rentalHours: saved.rentalHours ?? 48, watermark: saved.watermark};
    frame.contentWindow?.dispatchEvent(new CustomEvent('renderposter', {detail: draft}));
  }

  frame.addEventListener('posterready', update);
  // The template belongs to the form but lives above the preview, outside it.
  fields.posterTemplate.addEventListener('change', update);
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('lineupchange', update);
  form.addEventListener('creditschange', update);
  window.addEventListener('pageshow', update);
  update();

  function replaceStill(url) {
    if (still) URL.revokeObjectURL(still);
    still = url;
    update();
  }
  function draw(media, width, height) {
    if (!width || !height) return;
    const generation = ++imageGeneration;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const crop = cropRect(width, height, centerFrame);
    canvas.getContext('2d').drawImage(media, crop.left, crop.top, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (blob && generation === imageGeneration) replaceStill(URL.createObjectURL(blob));
    }, 'image/jpeg');
  }
  function resetStill() {
    imageGeneration++;
    replaceStill(undefined);
  }
  thumbnail?.querySelector('form')?.addEventListener('thumbnailpreview', ({detail}) => {
    if (detail) draw(detail, detail.width, detail.height);
    else resetStill();
  });

  const picker = form.querySelector('[data-bucket-picker]');
  if (!picker) return;
  const source = form.querySelector('[data-video]');
  const clip = picker.querySelector('[data-file-preview]');
  let decoder, url;
  function clear() {
    if (!decoder) return;
    decoder.onloadeddata = decoder.onerror = null;
    decoder.removeAttribute('src');
    decoder.load();
    decoder = undefined;
    URL.revokeObjectURL(url);
  }
  function resetSource() {
    clear();
    sourceDuration = undefined;
    resetStill();
  }
  function localFrame() {
    resetSource();
    const file = source?.files[0];
    if (!file) return;
    decoder = document.createElement('video');
    decoder.muted = true;
    decoder.playsInline = true;
    decoder.preload = 'auto';
    decoder.onloadeddata = () => {
      sourceDuration = decoder.duration;
      draw(decoder, decoder.videoWidth, decoder.videoHeight);
      clear();
    };
    decoder.onerror = clear;
    url = URL.createObjectURL(file);
    decoder.src = url;
  }
  source?.addEventListener('change', localFrame);
  fields.objectKey.addEventListener('change', resetSource);
  clip.addEventListener('loadeddata', () => { if (!clip.hidden) draw(clip, clip.videoWidth, clip.videoHeight); });
  window.addEventListener('pagehide', clear);
  if (source?.files.length) localFrame();
}

document.querySelectorAll('iframe.poster-preview').forEach(mountPoster);
