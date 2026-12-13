import './chart.js';

const demo = document.querySelector('.home-demo');
const frame = demo.querySelector('iframe');
const link = document.querySelector('.try-player');
link.setAttribute('aria-haspopup', 'dialog');
link.addEventListener('click', event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  frame.src = link.href;
  demo.showModal();
  demo.scrollTop = 0;
});
demo.addEventListener('close', () => {
  // Stop playback and reset the demo when the viewer leaves.
  frame.removeAttribute('src');
  frame.removeAttribute('height');
});

// Break the leading edge of the play mark into the dots and dashes in Stream's logo.
const canvas = link.querySelector('canvas');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const control = document.querySelector('.art-motion');
const ctx = canvas.getContext('2d');
function drawStream() {
  ctx.scale(2, 2);
  const icon = link.querySelector('svg');
  const mark = new Path2D(icon.querySelector('path').getAttribute('d'));
  const specks = [];
  // Keep the same texture in the reduced-motion version.
  let seed = 47;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 510; i++) {
    const y = (random() + random() - 1) * 158;
    const edge = 382 - Math.abs(y) * 1.76;
    const radius = 1 + 5 * random() ** 3;
    specks.push({ y: 220 + y, edge, radius, length: random() < .76 ? 0 : random() * 46, phase: random() });
  }
  function paint(phase) {
    ctx.clearRect(0, 0, 640, 440);
    const style = getComputedStyle(canvas);
    const colors = ['lime', 'pink', 'blue', 'yellow'].map(name => style.getPropertyValue('--home-' + name));
    const ink = style.color;
    ctx.fillStyle = ink;
    ctx.fill(mark);
    for (const [index, dot] of specks.entries()) {
      const t = (phase + dot.phase) % 1;
      const x = dot.edge + t * 340 - 84;
      const r = dot.radius * Math.min(1, t * 8, (1 - t) * 3);
      ctx.globalCompositeOperation = x < dot.edge ? 'destination-out' : 'source-over';
      ctx.fillStyle = index % 7 === 0 ? colors[index % colors.length] : ink;
      ctx.beginPath();
      ctx.roundRect(x, dot.y - r, dot.length * r / dot.radius + 2 * r, r * 2, r);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  icon.setAttribute('hidden', '');
  canvas.hidden = false;
  let paused = false;
  let elapsed = 0;
  let last;
  let animation;
  const brand = document.querySelector('.brand');
  const favicon = document.querySelector('link[rel=icon][type="image/svg+xml"]');
  const motionMedia = favicon.media;
  brand.classList.add('loop');
  function tick(now) {
    if (last === undefined || now - last >= 1000 / 30) {
      elapsed += now - (last ?? now);
      last = now;
      paint(elapsed / 6500);
    }
    animation = requestAnimationFrame(tick);
  }
  function update() {
    cancelAnimationFrame(animation);
    last = undefined;
    control.hidden = motion.matches;
    const moving = !paused && !motion.matches && !demo.open && !document.hidden;
    document.querySelector('.program-bill').classList.toggle('moving', moving);
    brand.classList.toggle('paused', !moving);
    if (document.hidden || demo.open || !visible) return;
    if (paused || motion.matches) paint(elapsed / 6500);
    else animation = requestAnimationFrame(tick);
  }
  control.addEventListener('click', () => {
    paused = !paused;
    favicon.media = paused ? 'not all' : motionMedia;
    control.setAttribute('aria-label', paused ? 'Resume animation' : 'Pause animation');
    control.querySelector('path').setAttribute('d', paused ? 'M3 1l11 7-11 7z' : 'M3 2h3v12H3zM10 2h3v12h-3z');
    update();
  });
  let visible = true;
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(canvas);
  new MutationObserver(update).observe(demo, { attributeFilter: ['open'] });
  document.addEventListener('visibilitychange', update);
  motion.addEventListener('change', update);
  // A paused mark still needs to follow theme changes.
  document.querySelector('link[data-appearance-dark]').addEventListener('load', update);
  new MutationObserver(update).observe(document.documentElement, { attributeFilter: ['data-appearance'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
  paint(0);
  update();
}
if (ctx?.roundRect) drawStream();
