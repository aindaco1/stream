import { escapeHtml as h } from './film-embed.js';
import { hidden, rowActions } from './offer-fields.js';

// Suggestions only. Keep every tag accepted by subtitleInfo available.
const names = new Intl.DisplayNames('en', { type: 'language', languageDisplay: 'standard' });
const languages = ['en', 'es', 'es-MX', 'pt-BR', 'pt-PT', 'fr', 'fr-CA', 'de', 'it',
  'ar', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'hi', 'nl', 'pl', 'ru', 'tr', 'uk']
  .map(code => `<option value="${code}" label="${h(names.of(code))}"></option>`).join('');

export function subtitleAnchor(filmId, programId) {
  return 'subtitles-' + (programId ? programId + '-' : '') + filmId;
}

export function subtitleHeading(id) {
  return `<h3 data-help-id="srt-help-${h(id)}" data-field-help="Add one UTF-8 SRT file per track, up to 512 KiB each. Use the arrows to put tracks in order. When you save, your changes also apply to programs that include this cut.">SRT subtitles</h3>`;
}

export function subtitleEditor(film, csrf, tracks = [], programId, memberTitle) {
  const anchor = subtitleAnchor(film.id, programId);
  const suggestions = h(anchor + '-languages');
  const row = track => `<fieldset class="subtitle-row">
    <legend class="info-caption">${track ? h(track.label + ' · ' + track.language) : 'New track'}</legend>
    ${hidden('track', track?.id || '')}
    <label>Track label<input name="label" maxlength="60" value="${h(track?.label)}" placeholder="English"></label>
    <label>Language<input name="language" list="${suggestions}" autocapitalize="off" spellcheck="false" maxlength="40" value="${h(track?.language)}" placeholder="en"></label>
    <label>Track type<select name="kind"><option value="subtitles">Subtitles</option><option value="captions"${track?.kind === 'captions' ? ' selected' : ''}>Captions (SDH)</option></select></label>
    <div class="subtitle-controls">
      <label class="primary-link secondary subtitle-file"><span>${track ? 'Replace' : 'Upload'}</span>
        <input type="file" name="file" accept=".srt" aria-label="${track ? 'Replace' : 'Upload'} SRT file" aria-describedby="srt-help-${h(programId || film.id)}"></label>
      ${rowActions('track')}
    </div>
    <small class="hint" data-track-language aria-live="polite"></small>
    <small class="hint" data-filename></small>
    ${track ? `<noscript><label><input type="checkbox" name="remove" value="${h(track.id)}">Remove this track</label></noscript>` : ''}
    </fieldset>`;
  return `<section class="subtitle-editor" id="${h(anchor)}">
    ${programId ? '<h4>' + h(memberTitle) + '</h4>' : subtitleHeading(film.id)}
    ${film.unsupportedSubtitles?.length ? `<p class="hint">The player could not read ${film.unsupportedSubtitles.map(h).join(', ')}. Upload an SRT to include those subtitles.</p>` : ''}
    <form method="post" action="/setup/subtitles/${encodeURIComponent(film.id)}#${h(anchor)}" enctype="multipart/form-data">
      ${programId ? hidden('program', programId) : ''}${hidden('csrf', csrf)}${hidden('revision', film.revision)}
      ${hidden('action', 'save-list')}${hidden('originalTracks', JSON.stringify(tracks.map(track => track.id)))}
      <datalist id="${suggestions}">${languages}</datalist>
      <template>${row()}</template>
      <div class="subtitle-rows">${tracks.length ? tracks.map(row).join('') : row()}</div>
      ${tracks.length ? `<noscript>${row()}</noscript>` : ''}
      <button type="button" class="secondary" data-add-track hidden>Add track</button>
      <div class="film-actions"><button type="submit">Save subtitles</button>
        <span role="status" data-track-status></span></div>
    </form></section>`;
}
