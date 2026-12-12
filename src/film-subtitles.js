import { safeVtt } from './media-compat.js';

export const maxSrtBytes = 512 * 1024;
export function readSrt(bytes, duration) {
  if (!bytes.length || bytes.length > maxSrtBytes) throw Error('Choose a nonempty SRT file up to 512 KiB.');
  let raw;
  try { raw = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { throw Error('Save the SRT as UTF-8 and try again.'); }
  const blocks = raw.replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n/);
  const time = '(\\d{2}:[0-5]\\d:[0-5]\\d),([0-9]{3})';
  const timing = new RegExp('^' + time + '\\s*-->\\s*' + time + '$');
  const cues = blocks.map((block,index) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const match = timing.exec(lines.shift()?.trim());
    if (!match || !lines.join('').trim() || match[1] + match[2] >= match[3] + match[4]) throw Error('Check the timing and text of SRT cue ' + (index+1) + '.');
    return match[1] + '.' + match[2] + ' --> ' + match[3] + '.' + match[4] + '\n' + lines.join('\n');
  });
  const vtt = safeVtt(cues.join('\n\n'),duration);
  if (!vtt.includes(' --> ')) throw Error('The SRT has no visible cues during this film.');
  if (new TextEncoder().encode(vtt).length > maxSrtBytes) throw Error('The converted subtitle track exceeds 512 KiB.');
  return vtt;
}

export function subtitleInfo(language, label, kind) {
  try {
    if (typeof language !== 'string' || !language.trim()) throw Error();
    language = new Intl.Locale(language.trim()).baseName;
  } catch { throw Error('Enter a language tag such as en or es-MX.'); }
  label = typeof label === 'string' ? label.trim() : '';
  if (language.length > 40 || !label || label.length > 60 || /[\p{C}<>"\\]/u.test(label) || !['subtitles','captions'].includes(kind)) throw Error('Choose a track type and enter a display label of up to 60 characters.');
  return {language,label,kind};
}

export async function subtitleEdits(data, duration) {
  let original;
  try { original = JSON.parse(data.get('originalTracks')); } catch { throw Error('Reload the subtitle editor and try again.'); }
  const ids = data.getAll('track');
  const [labels, languages, kinds, files] = ['label','language','kind','file'].map(name => data.getAll(name));
  const removed = new Set(data.getAll('remove'));
  const existingIds = ids.filter(Boolean);
  if (!Array.isArray(original) || original.some(id => typeof id !== 'string') ||
      [labels, languages, kinds, files].some(fields => fields.length !== ids.length) ||
      ids.some(id => typeof id !== 'string' || (id && !original.includes(id))) ||
      new Set(existingIds).size !== existingIds.length) throw Error('Reload the subtitle editor and try again.');
  const rows = [];
  for (const [i, id] of ids.entries()) {
    const file = files[i];
    if (file !== '' && typeof file?.arrayBuffer !== 'function') throw Error('Choose an SRT file.');
    if ((id && removed.has(id)) || (!id && !file.name && !labels[i] && !languages[i] && kinds[i] === 'subtitles')) continue;
    const track = subtitleInfo(languages[i], labels[i], kinds[i]);
    if (!id || file.name) {
      if (!/\.srt$/i.test(file.name)) throw Error('Choose an SRT file for each new track.');
      track.vtt = readSrt(new Uint8Array(await file.arrayBuffer()), duration);
    }
    rows.push({id, ...track});
  }
  return {original, rows};
}
