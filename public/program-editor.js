import { lineupSummary } from './film-embed.js';
import { watchSave } from './save-state.js';

for (const form of document.querySelectorAll('.program-editor')) {
  const library = form.querySelector('[data-slot=films]');
  const available = form.querySelector('.program-choices');
  const rows = () => [...form.querySelectorAll('.program-library li')];
  const checkbox = row => row.querySelector('input');
  const chosen = () => [...library.children];
  const { opening, closing, previewFilmId, rightsAccepted } = form.elements;
  const runtime = form.querySelector('[data-runtime]');
  const emptyOrder = form.querySelector('[data-empty-order]');
  const previewSeconds = form.elements.previewSeconds;
  function refresh() {
    const lineup = chosen();
    const selected = new Set(lineup.map(row => row.dataset.id));
    const extras = new Set([opening.value, closing.value].filter(Boolean));
    for (const row of rows()) {
      const input = checkbox(row);
      row.hidden = input.disabled = extras.has(row.dataset.id);
      const controls = row.querySelector('.lineup-moves');
      controls.hidden = !input.checked || lineup.length < 2;
      row.draggable = !controls.hidden;
      const [before, after] = controls.querySelectorAll('button');
      before.disabled = row === lineup[0];
      after.disabled = row === lineup.at(-1);
    }
    emptyOrder.hidden = Boolean(lineup.length);
    for (const [menu, other] of [[opening, closing], [closing, opening]]) {
      const role = menu.name, slot = menu.closest('[data-slot]');
      const input = form.elements[role + 'Title'], titleFor = form.elements[role + 'TitleFor'];
      input.placeholder = menu.value ? menu.selectedOptions[0].textContent : '';
      if (titleFor.value !== menu.value) { input.value = input.placeholder; titleFor.value = menu.value; }
      input.closest('.extra-title').hidden = !menu.value;
      slot.querySelector('[value="remove-' + role + '"]').hidden = !menu.value;
      slot.querySelector('[value="upload-' + role + '"]').textContent = menu.value ? 'Replace ' + role + ' video' : 'Add a new ' + role + ' video';
      for (const option of menu.options) option.disabled = Boolean(option.value && (selected.has(option.value) || option.value === other.value));
    }
    for (const option of previewFilmId.options) {
      option.hidden = option.disabled = Boolean(option.value && !selected.has(option.value) && !extras.has(option.value));
    }
    if (previewFilmId.selectedOptions[0]?.disabled) previewFilmId.value = '';
    const source = previewFilmId.value ? previewFilmId.selectedOptions[0] : lineup[0];
    const max = Number((source ?? previewFilmId.options[0]).dataset.previewMax);
    previewSeconds.max = String(max);
    if (Number(previewSeconds.value) > max) previewSeconds.value = String(max);
    const seconds = Math.round([...lineup, opening.selectedOptions[0], closing.selectedOptions[0]]
      .reduce((sum, item) => sum + Number(item?.dataset.duration || 0), 0));
    form.dispatchEvent(new Event('lineupchange'));
    runtime.textContent = lineupSummary(lineup.length, seconds);
  }
  function changeLineup() {
    rightsAccepted.checked = false;
    refresh();
  }
  form.addEventListener('change', event => {
    const row = event.target.closest('.program-library li');
    if (!row) return;
    (checkbox(row).checked ? library : available).append(row);
    changeLineup();
    checkbox(row).focus();
  });
  library?.addEventListener('click', event => {
    const button = event.target.closest('[data-move]');
    if (!button) return;
    const row = button.closest('li');
    const lineup = chosen();
    const neighbor = lineup[lineup.indexOf(row) + Number(button.dataset.move)];
    if (!neighbor) return;
    library.insertBefore(row, button.dataset.move === '-1' ? neighbor : neighbor.nextSibling);
    refresh();
    checkbox(row).focus();
  });
  let dragged;
  library?.addEventListener('dragstart', event => {
    dragged = event.target.closest('li[draggable="true"]');
    if (dragged) event.dataTransfer.setData('text/plain', dragged.dataset.id);
  });
  library?.addEventListener('dragover', event => { if (dragged) event.preventDefault(); });
  library?.addEventListener('drop', event => {
    event.preventDefault();
    const neighbor = event.target.closest('li[draggable="true"]');
    if (dragged && neighbor && dragged !== neighbor) {
      const bounds = neighbor.getBoundingClientRect();
      library.insertBefore(dragged, event.clientY < bounds.top + bounds.height / 2 ? neighbor : neighbor.nextSibling);
      refresh();
    }
    dragged = null;
  });
  library?.addEventListener('dragend', () => { dragged = null; });
  previewFilmId.addEventListener('change', refresh);
  for (const menu of [opening, closing]) menu.addEventListener('change', changeLineup);
  refresh();

  const actions = form.closest('.dashboard-film').querySelector('.title-actions');
  const preview = actions.querySelector('[data-private-preview]');
  const savePreview = actions.querySelector('[value=preview]');
  const publish = actions.querySelector('[value=publish]');
  const { update } = watchSave(form.querySelector('[value=save]'), {
    onChange(edited) {
      if (preview) preview.hidden = edited;
      savePreview.hidden = savePreview.disabled = !edited;
      publish.disabled = !edited && form.hasAttribute('data-current');
    }
  });
  form.addEventListener('lineupchange', update);

  // Incomplete lineups are valid drafts. Only publishing requires rights.
  const warning = document.createElement('p');
  warning.className = 'feedback error';
  warning.id = form.id + '-warning';
  warning.setAttribute('role', 'alert');
  let invalid, priorDescription;
  function clearWarning() {
    if (!invalid) return;
    invalid.removeAttribute('aria-invalid');
    if (priorDescription) invalid.setAttribute('aria-describedby', priorDescription);
    else invalid.removeAttribute('aria-describedby');
    warning.remove();
    emptyOrder.hidden = Boolean(chosen().length);
    invalid = null;
  }
  form.addEventListener('input', clearWarning);
  form.addEventListener('lineupchange', clearWarning);
  form.addEventListener('submit', event => {
    const action = event.submitter?.value;
    if (action !== 'publish' && action !== 'preview') return;
    clearWarning();
    const title = form.elements.title;
    if (!title.value.trim()) missing(title, 'Enter a program title.');
    else if (chosen().length < 2) missing(available.querySelector('li:not([hidden]) input') || library,
      'Choose at least two films. Opening and closing videos don’t count.');
    else if (action === 'publish' && !rightsAccepted.checked)
      missing(rightsAccepted, 'Confirm that you have permission to offer every video before publishing.');

    function missing(field, message) {
      event.preventDefault();
      if (field === library) field.tabIndex = -1;
      invalid = field;
      field.setAttribute('aria-invalid', 'true');
      // Read the correction on focus even in readers that only count aria-errormessage references.
      priorDescription = field.getAttribute('aria-describedby');
      field.setAttribute('aria-describedby', warning.id);
      warning.textContent = message;
      if (field.closest('.program-films')) {
        emptyOrder.hidden = true;
        available.before(warning);
      } else {
        field.closest('.field-pair, .help-heading').after(warning);
      }
      field.scrollIntoView({ block: 'center' });
      field.focus();
    }
  });
}
