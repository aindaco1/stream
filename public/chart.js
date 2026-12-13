// Delegate chart events because the dashboard can replace the revenue chart
// when pending fees settle. Each chart is a single keyboard stop.
function showBar(plot, index) {
  index = Math.max(0, Math.min(index, Number(plot.getAttribute('aria-valuemax'))));
  if (Number(plot.getAttribute('aria-valuenow')) === index) return;
  const bar = plot.getElementsByClassName('bar-value')[index];
  plot.querySelector('.selected')?.classList.remove('selected');
  bar.parentElement.classList.add('selected');
  plot.setAttribute('aria-valuenow', index);
  plot.setAttribute('aria-valuetext', bar.dataset.value);
  const readout = plot.parentElement.querySelector('.chart-dates :is(strong, select)');
  if (readout.matches('select')) readout.selectedIndex = index;
  else readout.textContent = bar.dataset.value;
}

function pointToBar(event) {
  const plot = event.target.closest('.chart-plot');
  if (!plot) return;
  const svg = plot.querySelector('svg');
  const bounds = svg.getBoundingClientRect();
  const fraction = (event.clientX - bounds.left) / bounds.width;
  showBar(plot, Math.floor(fraction * svg.viewBox.baseVal.width / plot.dataset.interval));
}
document.addEventListener('pointermove', pointToBar);
document.addEventListener('pointerdown', pointToBar);
document.addEventListener('keydown', event => {
  const plot = event.target.closest('.chart-plot');
  if (!plot) return;
  const current = Number(plot.getAttribute('aria-valuenow'));
  const keys = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1,
    ArrowUp: current + 1, Home: 0, End: Number(plot.getAttribute('aria-valuemax')) };
  if (!Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  showBar(plot, keys[event.key]);
});

for (const select of document.querySelectorAll('.chart-dates select')) {
  const plot = select.closest('.bar-chart').querySelector('.chart-plot');
  const update = () => showBar(plot, select.selectedIndex);
  select.addEventListener('change', update);
  window.addEventListener('pageshow', update);
}
