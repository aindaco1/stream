// Compare the editable values, in order. Prices like 4 and 4.00 are the same.
function values(form) {
  const data = [];
  for (const field of form.elements) {
    if (field.type === 'file') {
      data.push(field.files.length);
    } else if (field.name && field.matches('input:not([type=hidden]), select, textarea')) {
      if (field.type === 'checkbox' && !field.checked) continue;
      data.push([field.name, field.type === 'number' && field.value ? field.valueAsNumber : field.value.trim()]);
    }
  }
  return JSON.stringify(data);
}

export function watchSave(button, { read = values, status, onChange } = {}) {
  const form = button.form;
  let saved = read(form);
  const changed = () => saved !== read(form);
  function update(event) {
    const edited = changed();
    button.disabled = !edited || form.getAttribute('aria-busy') === 'true';
    if (status?.textContent && (edited || (event && event.type !== 'pageshow'))) status.textContent = '';
    onChange?.(edited);
  }
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  // Poster templates sit beside the form, so their events don't bubble to it.
  form.elements.posterTemplate?.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  update();
  return { changed, update, markSaved() { saved = read(form); update(); } };
}
