import { escapeHtml, infoFields, posterChoice, posterOptions } from './film-embed.js';
import { centerFrame } from './thumbnail-frame.js';

export function thumbnailUrl(item) {
  return item?.thumbnail ? '/setup/thumbnail/' + encodeURIComponent(item.id) + '/poster.jpg?v=' + encodeURIComponent(item.thumbnail) : '';
}

export function posterWorkspace(item, fields, films) {
  const template = posterChoice(films ? item.posterTemplate : item.info?.posterTemplate);
  const preview = {
    title: item.title, duration: item.duration, artwork: thumbnailUrl(item), previewSeconds: item.previewSeconds,
    prices: item.prices, rentalHours: item.rentalHours, watermark: item.screenerWatermark,
    films: films?.map(({id, title, duration, thumbnail, info}) => ({
      id, title, duration, artwork: thumbnailUrl({id, thumbnail}),
      info: Object.fromEntries(infoFields.filter(({name}) => info?.[name]).map(({name}) => [name, info[name]]))
    }))
  };
  return `<div class="poster-workspace">
    <div class="poster-pane">
      <label>Poster template<select name="posterTemplate" form="info-${escapeHtml(item.id)}">${posterOptions(template)}</select></label>
      <iframe class="poster-preview" title="Poster preview" src="/poster-frame" loading="lazy"
        width="640" height="610" data-item="${escapeHtml(item.id)}" data-preview="${escapeHtml(JSON.stringify(preview))}"></iframe>
    </div><div class="poster-fields">${fields}</div></div>`;
}

export function thumbnailEditor(film, csrf, heading = 'h3') {
  const id = encodeURIComponent(film.id);
  const url = '/setup/thumbnail/' + id;
  const version = escapeHtml(film.thumbnail || '');
  const poster = `<img class="thumbnail-poster" width="640" height="360" alt="Saved thumbnail for ${escapeHtml(film.title)}"
    ${version ? `src="${url}/poster.jpg" loading="lazy"` : 'hidden'}>`;
  const controls = [['zoom', 'Zoom', 100, 200], ['x', 'Horizontal position', 0, 100], ['y', 'Vertical position', 0, 100]]
    .map(([name, label, min, max]) => `<label>${label}<input type="range" name="${name}" min="${min}" max="${max}" value="${centerFrame[name]}"><span class="hint" aria-hidden="true"></span></label>`).join('');
  return `<section class="film-thumbnail" id="thumbnail-${id}"><${heading}>Thumbnail</${heading}>
    ${film.uploads ? `<form class="thumbnail-editor"${film.members ? ' data-program' : ''} aria-label="Thumbnail for ${escapeHtml(film.title)}"
      data-version="${version}" data-csrf="${escapeHtml(csrf)}" data-url="${url}">
      <noscript>Enable JavaScript to preview and save a thumbnail.</noscript>
      <div class="thumbnail-source">
        <label>Thumbnail image<input type="file" accept="image/jpeg,image/png,image/webp"></label>
        <div class="thumbnail-preview">${poster}
          <canvas width="640" height="360" aria-label="Thumbnail preview in the player’s 16:9 frame" hidden></canvas>
          <span class="thumbnail-empty">No thumbnail yet</span>
        </div>
      </div>
      <fieldset class="thumbnail-framing" hidden><legend>Framing</legend><div class="thumbnail-sliders">${controls}</div></fieldset>
      <div class="film-actions">
        <button type="submit" disabled>Save thumbnail</button>
        <button type="button" class="secondary" data-reframe${version ? '' : ' hidden'}>Adjust saved framing</button>
        <button type="button" class="secondary" data-delete${version ? '' : ' hidden'}>Remove thumbnail</button>
      </div>
      <p role="status"></p>
    </form>` : `<div class="thumbnail-readonly"><a href="/setup/r2/uploads/${id}">Enable uploads for this bucket</a>${poster}</div>`}
    </section>`;
}
