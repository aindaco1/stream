import { escapeHtml as h } from './film-embed.js';

// Keep gaps between columns visible even on a phone. Adjacent samples share
// a highlight on long timelines but retain their own height and exact value.
export function barChart({ label, points, selected, start, end, interval = 1, duration = points.length, readout }) {
  const stride = Math.ceil(points.length / 60);
  let bars = '';
  for (let i = 0; i < points.length; i += stride) {
    const x = i * interval;
    const width = Math.min(stride * interval, duration - x);
    const active = selected >= i && selected < i + stride;
    bars += `<g${active ? ' class="selected"' : ''}><rect class="bar-track" x="${x}" width="${width}" height="100"/>`;
    for (let j = i; j < Math.min(i + stride, points.length); j++) {
      const { height, value } = points[j];
      const left = j * interval;
      bars += `<rect class="bar-value" data-value="${h(value)}" x="${left}" y="${100 - height}" width="${Math.min(interval, duration - left)}" height="${height}"/>`;
    }
    bars += '</g>';
  }
  const current = h(points[selected].value);
  return `<div class="bar-chart">
    <div class="chart-plot" tabindex="0" role="slider" aria-label="${h(label)}" data-interval="${interval}"
      aria-valuemin="0" aria-valuemax="${points.length - 1}" aria-valuenow="${selected}" aria-valuetext="${current}">
      <svg aria-hidden="true" viewBox="0 0 ${duration} 100" preserveAspectRatio="none">${bars}</svg>
    </div>
    <div class="chart-dates"><span>${h(start)}</span>${readout || '<strong>' + current + '</strong>'}<span>${h(end)}</span></div>
  </div>`;
}

// Illustrative 15-second intervals, using the same controls as the filmmaker dashboard.
const sample = [100,98,96,94,94,93,92,89,87,87,86,83,82,81,80,80,79,78,77,62,60,59,56,56,55,54,53,53,52,50,49,49,48,48,48,46,45,44,41];
export const sampleRetention = (selected = 19) => barChart({
  label: 'Sample audience retention by time in film', start: '0:00', end: '9:39', selected, interval: 15, duration: 579,
  points: sample.map((height, i) => ({ height, value: Math.floor(i / 4) + ':' + String(i % 4 * 15).padStart(2, '0') + ' · ' + height + '%' }))
});
