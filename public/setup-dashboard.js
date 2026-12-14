import './chart.js';
import { mountFieldHelp } from './field-help.js';
import { watchSave } from './save-state.js';
import { emailSeparator, invitationLimit, mailbox } from './mailbox.js';
import { creditProblem, embedLayout, iframeCode, posterFrameStyle, selectedFields } from './film-embed.js';

function openFilmAtFragment() {
  const target = document.getElementById(location.hash.slice(1));
  const card = target?.closest('details.dashboard-film');
  if (card && !card.open) {
    card.open = true;
    target.scrollIntoView({ block: 'start' });
  }
}

openFilmAtFragment();
window.addEventListener('hashchange', openFilmAtFragment);

for (const builder of document.querySelectorAll('.film-sharing')) {
  const populated = builder.dataset.populated.split(',');
  const form = builder.querySelector('form');
  const frame = builder.querySelector('iframe');
  const code = builder.querySelector('.embed-code');
  const status = builder.querySelector('.copy-status');
  const link = builder.querySelector('.player-link');
  const manual = builder.querySelector('.manual-copy');
  const card = builder.closest('.dashboard-film');
  const program = builder.hasAttribute('data-program');
  const editor = card.querySelector('.film-info-editor');
  function update() {
    const data = new FormData(form);
    const selection = data.getAll('include').join(',');
    const fields = selectedFields(selection);
    const style = data.get('poster');
    const layoutFor = source => embedLayout(source, fields, populated, program, style, Number(builder.dataset.lineupSize));
    const layout = layoutFor(builder.dataset.player);
    const preview = layoutFor(builder.dataset.preview);
    if (frame.src !== preview.src) frame.src = preview.src;
    frame.height = layout.height;
    frame.style.cssText = posterFrameStyle(layout.height);
    code.value = iframeCode(layout, frame.title);
    builder.querySelector('.public-player').href = link.value = layout.src;
    manual.hidden = true;
    if (editor) {
      editor.elements.show.value = selection;
      editor.elements.poster.value = style === editor.elements.posterTemplate.value ? '' : style;
    }
    status.textContent = '';
  }
  // A history traversal may restore checkbox values without firing change.
  window.addEventListener('pageshow', () => requestAnimationFrame(update));
  form.addEventListener('change', update);
  editor?.elements.posterTemplate.addEventListener('change', event => {
    form.elements.poster.value = event.target.value;
    update();
  });
  form.addEventListener('submit', event => { event.preventDefault(); update(); });
  function copyButton(selector, field, label) {
    builder.querySelector(selector).addEventListener('click', async () => {
      manual.hidden = true;
      try {
        await navigator.clipboard.writeText(field.value);
        status.textContent = label + ' copied.';
      } catch {
        manual.hidden = field !== link;
        field.focus();
        field.select();
        status.textContent = 'Copy the selected ' + label.toLowerCase() + '.';
      }
    });
  }
  copyButton('.copy-embed', code, 'Embed code');
  copyButton('.copy-player', link, 'Player link');
}

function filmDetails(form) {
  // Only compare what Save film details persists. The hidden embed choices
  // belong to the sharing preview, and empty credit rows are discarded.
  const { title, byline, synopsis, message, posterTemplate } = form.elements;
  const credits = Array.from(form.querySelectorAll('.credit-row'), row => [
    row.querySelector('[name=creditRole]').value.trim(), row.querySelector('[name=creditName]').value.trim()
  ]).filter(([role, name]) => role || name);
  return JSON.stringify([title.value.trim(), byline.value.trim(), synopsis.value.trim(), message.value.trim(),
    posterTemplate.value, credits]);
}

for (const form of document.querySelectorAll('.film-info-editor')) {
  const status = form.querySelector('[data-details-status]');
  const save = form.querySelector('[type=submit]');
  const { update, changed } = watchSave(save, { read: filmDetails, status });
  form.addEventListener('creditschange', update);
  // Publish film uses the saved details. Don't silently discard an edit.
  const publish = form.closest('.dashboard-film').querySelector('.title-actions [value=public]');
  publish?.form.addEventListener('submit', event => {
    if (event.submitter !== publish) return;
    if (!form.reportValidity()) return event.preventDefault();
    if (!changed()) return;
    event.preventDefault();
    status.textContent = 'Save film details before publishing.';
    save.focus();
  });
}

for (const button of document.querySelectorAll('.price-editor button[type=submit]')) watchSave(button);

function removeRow(row) {
  for (const button of row.querySelectorAll('.info-button')) {
    document.getElementById(button.getAttribute('aria-describedby'))?.remove();
  }
  row.remove();
}

function editRows(list, add, appendRow, onChange) {
  function syncActions() {
    for (const row of list.children) {
      row.querySelector('.row-actions').hidden = false;
      row.querySelector('[data-row-action=up]').disabled = !row.previousElementSibling;
      row.querySelector('[data-row-action=down]').disabled = !row.nextElementSibling;
    }
  }
  function changed(row) {
    syncActions();
    onChange();
    row.querySelector('input:not([type=hidden])').focus();
  }
  add.hidden = false;
  add.addEventListener('click', () => changed(appendRow()));
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-row-action]');
    if (!button) return;
    const row = button.closest('.credit-row, .subtitle-row');
    const action = button.dataset.rowAction;
    if (action === 'remove') {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      removeRow(row);
      changed(neighbor || appendRow());
    } else {
      if (action === 'up') row.previousElementSibling.before(row);
      else row.nextElementSibling.after(row);
      changed(row);
    }
  });
  syncActions();
  return syncActions;
}

for (const editor of document.querySelectorAll('.credit-editor')) {
  const list = editor.querySelector('.credit-rows');
  const add = editor.querySelector('.add-credit');
  // The server leaves an empty row for editing without JavaScript.
  const blank = list.lastElementChild.cloneNode(true);
  if (list.children.length > 1) list.lastElementChild.remove();
  const roleOf = row => row.querySelector('[name=creditRole]');
  const nameOf = row => row.querySelector('[name=creditName]');

  function updateRows() {
    const rows = [...list.children];
    const entries = rows.map(row => ({role:roleOf(row).value.trim(), name:nameOf(row).value.trim()}));
    const problem = creditProblem(entries.filter(entry => entry.name || entry.role), Number(editor.dataset.limit));
    for (const [index, row] of rows.entries()) {
      const name = nameOf(row);
      name.required = Boolean(entries[index].role);
      name.setCustomValidity('');
    }
    const incomplete = rows.find((row, i) => entries[i].role && !entries[i].name);
    nameOf(incomplete || rows[rows.length - 1]).setCustomValidity(problem);
  }

  list.addEventListener('input', updateRows);
  editRows(list, add, () => {
    const row = blank.cloneNode(true);
    list.append(row);
    return row;
  }, () => {
    updateRows();
    editor.dispatchEvent(new Event('creditschange', {bubbles:true}));
  });
  updateRows();
}

for (const form of document.querySelectorAll('.screen-create form')) {
  // Keep the original textarea as a working list field without JS.
  if (!window.FormDataEvent) continue;
  const { emails, scope } = form.elements;
  const guests = new Set();
  const field = document.createElement('div');
  field.className = 'invite-list';
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  emails.before(field, status);
  field.append(emails);

  function problem(email) {
    if (!email) return 'Check the email address left in the field.';
    if (guests.size >= invitationLimit && !guests.has(email)) return 'Invite up to ' + invitationLimit + ' people.';
    return '';
  }
  function validate(show = true) {
    let error = emails.value ? problem(mailbox(emails.value)?.toLowerCase()) : '';
    if (!emails.value && scope.value === 'person' && !guests.size) error = 'Add an email address for a per-person limit.';
    emails.setCustomValidity(error);
    status.textContent = show ? error : '';
    form.querySelector('button[value="create"]').textContent = guests.size || emails.value.trim() ? 'Send invitations' : 'Create screening link';
  }
  function add(email) {
    if (guests.has(email)) return;
    guests.add(email);
    const chip = document.createElement('span');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove ' + email);
    remove.onclick = () => {
      guests.delete(email);
      chip.remove();
      validate();
      emails.focus();
    };
    chip.append(email, remove);
    emails.before(chip);
  }
  function complete() {
    const pending = [];
    for (const value of emails.value.split(emailSeparator).filter(Boolean)) {
      const email = mailbox(value)?.toLowerCase();
      if (problem(email)) pending.push(value);
      else add(email);
    }
    emails.value = pending.join(' ');
    validate();
  }
  emails.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if ([',', ' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      complete();
    } else if (event.key === 'Backspace' && !emails.value) {
      event.preventDefault();
      emails.previousElementSibling?.querySelector('button').click();
    }
  });
  emails.addEventListener('input', event => {
    if (event.isComposing) return;
    if (event.inputType === 'insertFromPaste' || emailSeparator.test(emails.value)) complete();
    else validate(Boolean(status.textContent));
  });
  emails.addEventListener('blur', complete);
  scope.addEventListener('change', complete);
  form.addEventListener('submit', event => {
    complete();
    if (!emails.reportValidity()) event.preventDefault();
  });
  form.addEventListener('formdata', event => {
    event.formData.set('emails', [...guests, emails.value].filter(Boolean).join(','));
  });
  complete();
}

// Fetch just the requested shared password. Clear the value on hide, including
// when a browser keeps this page in its back/forward cache.
let hidePassword;
window.addEventListener('pagehide', () => hidePassword?.());
document.addEventListener('visibilitychange', () => { if (document.hidden) hidePassword?.(); });
for (const button of document.querySelectorAll('[data-show-password]')) {
  const row = document.getElementById(button.getAttribute('aria-controls'));
  const error = button.closest('.screen-link').querySelector('[data-password-error]');
  const input = row.querySelector('input');
  const label = button.firstElementChild;
  let timer;
  function hide() {
    clearTimeout(timer);
    input.value = '';
    row.hidden = true;
    row.querySelector('[role=status]').textContent = '';
    label.textContent = 'Show password';
    button.setAttribute('aria-expanded', 'false');
    hidePassword = undefined;
  }
  button.hidden = false;
  button.closest('details.dashboard-film')?.addEventListener('toggle', event => {
    if (!event.target.open && hidePassword === hide) hide();
  });
  button.addEventListener('click', async () => {
    if (button.hasAttribute('aria-busy')) return;
    if (!row.hidden) return hide();
    hidePassword?.();
    hidePassword = hide;
    error.textContent = '';
    button.setAttribute('aria-busy', 'true');
    try {
      const body = new URLSearchParams(new FormData(button.form));
      body.set('action', 'reveal-password');
      const response = await fetch(button.form.getAttribute('action'), { method:'POST', body, cache:'no-store', redirect:'error' });
      if (!response.ok) throw Error();
      const {password} = await response.json();
      if (hidePassword !== hide || document.hidden) return;
      input.value = password;
      row.hidden = false;
      label.textContent = 'Hide password';
      button.setAttribute('aria-expanded', 'true');
      timer = setTimeout(hide, 30000);
    } catch {
      if (hidePassword === hide) {
        hide();
        error.textContent = 'Couldn’t show the password. Reload the dashboard and try again.';
      }
    } finally { button.removeAttribute('aria-busy'); }
  });
}

for (const button of document.querySelectorAll('[data-copy-screening], [data-copy-password]')) {
  button.hidden = false;
  const row = button.closest('.link-copy');
  const input = row.querySelector('input');
  const password = button.hasAttribute('data-copy-password');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      row.querySelector('[role=status]').textContent = password ? 'Password copied.' : 'Link copied.';
    } catch {
      input.focus();
      input.select();
      row.querySelector('[role=status]').textContent = password ? 'Copy the selected password.' : 'Copy the selected link.';
    }
  });
}

for (const form of document.querySelectorAll('.subtitle-editor form')) {
  const list = form.querySelector('.subtitle-rows');
  const add = form.querySelector('[data-add-track]');
  const blank = form.querySelector('template').content.firstElementChild;

  function hasTrack({ track, label, language, kind, file }) {
    return Boolean(track.value || label.value || language.value || file.files.length || kind.value !== 'subtitles');
  }
  function prepare(row) {
    const { track, label, language, file } = row.elements;
    function validate() {
      const used = hasTrack(row.elements);
      label.required = language.required = used;
      file.required = used && !track.value;
      row.querySelector('[data-filename]').textContent = file.files[0]?.name || '';
    }
    row.addEventListener('input', validate);
    validate();
  }
  function addRow(track) {
    const row = blank.cloneNode(true);
    if (track) {
      row.querySelector('legend').textContent = track.label + ' · ' + track.language;
      for (const name of ['label', 'language', 'kind']) row.querySelector('[name=' + name + ']').value = track[name];
      row.querySelector('[name=track]').value = track.id;
      row.querySelector('.subtitle-file span').textContent = 'Replace';
      row.elements.file.setAttribute('aria-label', 'Replace SRT file');
    }
    list.append(row);
    mountFieldHelp(row);
    prepare(row);
    return row;
  }
  function trackValues() {
    // An empty new row is a placeholder. Any selected SRT is a replacement,
    // even if its filename matches the one previously uploaded.
    return JSON.stringify([...list.children].filter(row => hasTrack(row.elements)).map(row => {
      const { track, label, language, kind, file } = row.elements;
      return [track.value, label.value.trim(), language.value.trim(), kind.value, file.files.length];
    }));
  }
  const status = form.querySelector('[data-track-status]');
  const { changed, update, markSaved } = watchSave(form.querySelector('[type=submit]'), { read:trackValues, status });
  Array.from(list.children).forEach(prepare);
  const syncActions = editRows(list, add, addRow, update);
  // The same film may be editable both on its own and in several programs.
  const endpoint = form.getAttribute('action').split('#')[0];
  document.addEventListener('subtitlessaved', ({detail}) => {
    if (detail.endpoint !== endpoint) return;
    if (detail.source !== form && changed()) {
      status.textContent = 'Someone saved changes to these subtitles. Reload the page to see the latest tracks.';
      return;
    }
    Array.from(list.children).forEach(removeRow);
    detail.tracks.forEach(addRow);
    if (!list.childElementCount) addRow();
    syncActions();
    form.elements.originalTracks.value = JSON.stringify(detail.tracks.map(track => track.id));
    markSaved();
    status.textContent = detail.source === form ? 'Subtitles saved.' : '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.inert || !changed()) return;
    const body = new FormData(form);
    form.inert = true;
    try {
      const response = await fetch(endpoint, {method:'POST', body, headers:{Accept:'application/json'}});
      if (!response.ok) throw Error((await response.text()).slice(0, 240) || 'Subtitles could not be saved.');
      const {tracks} = await response.json();
      document.dispatchEvent(new CustomEvent('subtitlessaved', {detail:{endpoint, tracks, source:form}}));
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? 'We couldn\'t save your subtitles. Check your connection and try again.' : error.message;
    } finally {
      form.inert = false;
      form.querySelector('[type=submit]').focus({preventScroll:true});
    }
  });
}
