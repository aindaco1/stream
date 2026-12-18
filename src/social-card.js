import sharp from 'sharp';
import { escapeHtml } from './film-embed.js';

// A title card needs no film frames or playback access.
function titleCard(title) {
  const words = title.trim().match(/[^\s]{1,32}/gu) || [];
  const lines = [];
  const lineLimit = title.length > 100 ? 32 : 24;
  for (const word of words) {
    if (!lines.length || lines.at(-1).length + word.length >= lineLimit) lines.push(word);
    else lines[lines.length - 1] += ' ' + word;
  }
  const visible = lines.slice(0, 6);
  if (lines.length > visible.length) visible[5] += '…';
  const size = Math.min(visible.length > 1 ? 64 : 76, Math.floor(1060 / Math.max(...visible.map(line => line.length), 1)));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="#151513"/>
    <g fill="#faf9f4" font-family="DejaVu Sans, sans-serif" font-weight="bold">
    <text x="60" y="84" font-size="34">Stream</text>
    ${visible.map((line, i) => `<text x="60" y="${358 + (i - (visible.length - 1) / 2) * 68}" font-size="${size}">${escapeHtml(line)}</text>`).join('')}
    </g></svg>`);
}

export async function publicCard(catalog, id) {
  const current = () => catalog.get(id, { entitled: false });
  const film = current();
  if (!film || film.id !== id) return;
  const poster = film.thumbnail ? await catalog.poster(id) : null;
  const rendered = await sharp(poster || titleCard(film.title))
    .resize(1200, 630, { fit: 'contain', background: '#151513' })
    .jpeg({ quality: 80 }).toBuffer();
  // The owner may have unpublished or replaced the artwork during rendering.
  const latest = current();
  if (latest?.id === id && latest.title === film.title && latest.thumbnail === film.thumbnail) return rendered;
}
