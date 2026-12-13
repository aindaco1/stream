import { escapeHtml as esc, infoFields, lineupSummary, posterChoice, renderProgramEntry } from './film-embed.js';
import { filmTabUrl } from './film-workspace.js';
import { formatDuration, hidden, programOfferSummary } from './offer-fields.js';
import { subtitleEditor, subtitleHeading } from './subtitle-editor.js';
import { maxPreviewSeconds, savedPreviewSeconds } from './prices.js';
import { posterWorkspace, thumbnailEditor, thumbnailUrl } from './thumbnail-view.js';

export const programRights = 'I own these videos or have permission to offer the entire lineup for the rental and purchase options I selected.';

export function submittedLineup(data) {
  const films = Object.keys(data).filter(key => key.startsWith('main-') && data[key] === 'yes')
    .map(key => ({ filmId: key.slice(5), role: 'film' }));
  function extra(role) {
    if (!data[role] || data.action === 'remove-' + role) return [];
    const title = data[role + 'TitleFor'] === data[role] && data[role + 'Title'];
    return [{filmId:data[role], role, ...(title && {title})}];
  }
  return [...extra('opening'), ...films, ...extra('closing')];
}

function options(films, selected, empty) {
  return '<option value="" data-preview-max="' + maxPreviewSeconds() + '">' + empty + '</option>' + films.map(film =>
    `<option value="${esc(film.id)}" data-duration="${esc(film.duration)}" data-preview-max="${maxPreviewSeconds(film.duration)}"${selected === film.id ? ' selected' : ''}>${esc(film.title)}</option>`).join('');
}

// A saved draft can differ from the public edition even before the first edit
// on this page (including a new price or a changed film in the lineup).
function matchesPublished(program, byId, preview) {
  const live = program.publishedOffer;
  return live?.lineup && program.rights && live.title === program.title && live.curator === program.curator &&
    posterChoice(live.posterTemplate) === posterChoice(program.posterTemplate) &&
    live.prices.rent === program.prices.rent && live.prices.buy === program.prices.buy &&
    live.rentalHours === program.rentalHours && !!live.screenerWatermark === !!program.screenerWatermark &&
    live.previewId === preview?.id && live.previewSeconds === program.previewSeconds &&
    live.lineup.length === program.members.length && live.lineup.every((item, i) => {
      const member = program.members[i], film = byId.get(member.filmId);
      return item.id === member.filmId && item.role === member.role && item.revision === film?.revision &&
        item.title === (member.title || film?.title);
    });
}

export function renderProgramEditor(program, films, csrf, tracks = new Map()) {
  const included = new Set(program.members.map(m => m.filmId));
  films = films.filter(f => !f.archived || included.has(f.id));
  const byId = new Map(films.map(film => [film.id, film]));
  const ordered = program.members.filter(item => item.role === 'film').map(item => byId.get(item.filmId)).filter(Boolean);
  const selected = new Set(ordered.map(film => film.id));
  const previewSource = byId.get(program.previewFilmId) ?? ordered[0];
  const duration = program.members.reduce((sum, item) => sum + (byId.get(item.filmId)?.duration || 0), 0);
  const extras = new Set(program.members.filter(item => item.role !== 'film').map(item => item.filmId));
  function extraSlot(role, title) {
    const member = program.members.find(item => item.role === role);
    const film = byId.get(member?.filmId);
    return `<div class="program-extra" data-slot="${role}"><div class="extra-picker"><label for="${esc(program.id)}-${role}">${title} video</label>
      <select id="${esc(program.id)}-${role}" name="${role}">${options(films, film?.id, 'None')}</select></div>
      <div class="extra-title"${film ? '' : ' hidden'}><label>${title} title in this program<input name="${role}Title" type="text" maxlength="160" placeholder="${esc(film?.title)}" value="${esc(member?.title || film?.title)}"></label>
        ${hidden(role + 'TitleFor',film?.id)}</div>
      <div class="film-actions"><button class="secondary" name="action" value="upload-${role}">${film ? 'Replace ' + role + ' video' : 'Add a new ' + role + ' video'}</button>
      <button class="secondary" name="action" value="remove-${role}"${film ? '' : ' hidden'}>Remove ${role}</button></div></div>`;
  }
  function filmRow(film) {
    const checked = selected.has(film.id);
    return `<li data-id="${esc(film.id)}" data-artwork="${esc(thumbnailUrl(film))}" data-duration="${esc(film.duration)}" data-preview-max="${maxPreviewSeconds(film.duration)}"${extras.has(film.id) ? ' hidden' : ''}>
      <label><input type="checkbox" name="main-${esc(film.id)}" value="yes"${checked ? ' checked' : ''}><span>${esc(film.title)}</span></label>
      <small>${film.archived ? 'Archived · ' : ''}${formatDuration(film.duration)}</small>
      <div class="lineup-moves" hidden>
        <button type="button" class="secondary" data-move="-1" aria-label="Move ${esc(film.title)} up">↑</button>
        <button type="button" class="secondary" data-move="1" aria-label="Move ${esc(film.title)} down">↓</button>
        <span aria-hidden="true" class="drag-handle" title="Drag to reorder">⠿</span>
      </div></li>`;
  }
  const available = films.filter(film => !film.programId && !selected.has(film.id));
  const id = esc(program.id);
  const subtitleMembers = program.members.filter(member => byId.has(member.filmId) && !byId.get(member.filmId).archived);
  const subtitles = subtitleMembers.map(member => {
    const film = byId.get(member.filmId);
    return subtitleEditor(film, csrf, tracks.get(film.id), program.id, member.title || film.title);
  }).join('');
  const maxPreview = maxPreviewSeconds(previewSource?.duration);
  const fields = `<form method="post" action="/setup/program/${id}" id="info-${id}" class="program-editor" data-poster-form${matchesPublished(program, byId, previewSource) ? ' data-current' : ''}>
      ${hidden('csrf', csrf)}${hidden('version', program.version)}
      <div class="field-pair"><label>Program title<input name="title" maxlength="160" value="${esc(program.title)}"></label>
      <label>Curated by <small>(optional)</small><input name="curator" maxlength="160" value="${esc(program.curator)}" placeholder="Curator\'s name or names"></label></div>
      <fieldset class="program-lineup"><legend>Screening order</legend><div class="field-stack">
        ${extraSlot('opening', 'Opening')}
        <div class="program-films"><div class="section-head"><strong>Films</strong>
          <span class="hint" data-runtime aria-live="polite">${lineupSummary(ordered.length, duration)}</span></div>
          <ol class="program-library" data-slot="films" aria-label="Films in screening order">${ordered.map(filmRow).join('')}</ol>
          <p class="hint" data-empty-order${ordered.length ? ' hidden' : ''}>${films.length ? 'Choose at least two films below.' : 'Your library is empty. Add films from the Dashboard to build your lineup.'}</p>
          <ul class="program-library program-choices" aria-label="Available films">${available.map(filmRow).join('')}</ul>
        </div>
        ${extraSlot('closing', 'Closing')}
      </div></fieldset>
      <div class="field-pair"><label>Preview video<select name="previewFilmId">${options(films, program.previewFilmId, 'First film in the lineup')}</select></label>
      <label>Free preview (seconds)<input type="number" name="previewSeconds" min="0" max="${maxPreview}" required value="${savedPreviewSeconds(program.previewSeconds, previewSource?.duration)}"></label></div>
      <label class="rights-choice"><input type="checkbox" name="rightsAccepted" value="yes"${program.rights ? ' checked' : ''}><span>${esc(programRights)}</span></label>
      ${program.published ? '<p class="hint">Viewers still see the published version until you choose Publish changes.</p>' : ''}
      <div class="film-actions"><button name="action" value="save">Save draft</button></div>
    </form>
    ${program.bucket ? thumbnailEditor({ ...program, uploads: program.bucket.uploads }, csrf) :
      '<p><a href="/setup/settings#storage">Connect storage</a> to upload a program thumbnail.</p>'}
    ${subtitles ? `<section class="section-stack">${subtitleHeading(program.id)}${subtitles}</section>` : ''}`;
  return posterWorkspace(program, fields, films);
}

export function renderPrivateProgram(program, films, path, tracks = '') {
  const byId = new Map(films.map(film => [film.id, film]));
  const first = program.members.find(item => item.role === 'film');
  const posterId = program.thumbnail ? program.id : byId.get(first?.filmId)?.thumbnail ? first.filmId : '';
  const poster = posterId ? `/setup/thumbnail/${esc(posterId)}/poster.jpg` : '';
  const video = program.previewSeconds ? `<video controls playsinline preload="metadata"${poster ? ` poster="${poster}"` : ''} src="${esc(path)}/clip.mp4">${tracks}</video>` :
    (poster ? `<img class="program-poster" src="${poster}" alt="Program thumbnail">` : '');
  const items = program.members.map(item => {
    const film = byId.get(item.filmId);
    if (!film) return '';
    const posterUrl = film.thumbnail ? `/setup/thumbnail/${encodeURIComponent(film.id)}/poster.jpg` : '';
    return `<li>${renderProgramEntry({...film, title:item.title || film.title, role:item.role}, infoFields, posterUrl)}</li>`;
  }).join('');
  return `<p class="account">Private program preview</p><div class="private-screening">
    <div class="private-player">${program.curator ? `<p>Curated by ${esc(program.curator)}</p>` : ''}${video}<p>${esc(programOfferSummary(program))}</p></div>
    <section><h2>In this program</h2><ol class="program-list private-lineup" role="list">${items}</ol></section></div>
    <a href="${esc(filmTabUrl(program.id, 'details'))}">Back to program</a>`;
}
