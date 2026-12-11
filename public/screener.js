import { observeAudience } from './audience.js';
const video = document.querySelector('video');
const progress = new URL('progress', location.href);
const resumeKey = 'stream-screen-resume';
let saved;
try {
  const previous = JSON.parse(localStorage.getItem(resumeKey));
  if (previous?.session === video.dataset.session && previous.expires > Date.now()) saved = previous;
  else localStorage.removeItem(resumeKey);
} catch {}
video.addEventListener(
  'loadedmetadata',
  () => {
    if (saved?.position > 0 && saved.position < video.duration) video.currentTime = saved.position;
  },
  { once: true }
);
const checkpoint = {
  read: () => saved?.report,
  write(session, report, ended) {
    try {
      if (ended) localStorage.removeItem(resumeKey);
      else
        localStorage.setItem(
          resumeKey,
          JSON.stringify({ session, report, position: video.currentTime, expires: Date.now() + 86400000 })
        );
    } catch {}
  }
};
observeAudience(
  video,
  (report, ended) => {
    fetch(progress, {
      method: 'POST',
      keepalive: true,
      body: new URLSearchParams({
        session: video.dataset.session,
        report: JSON.stringify(report),
        ended: ended ? '1' : '0'
      })
    }).catch(() => {});
    if (ended) {
      video.controls = false;
      document.querySelector('[role=status]').innerHTML =
        'Screening complete. <a href="./">Return to screening</a>';
    }
  },
  () => video.dataset.session,
  checkpoint
);
const playlist =
  'index.m3u8' + (video.dataset.subtitle ? '?subtitle=' + encodeURIComponent(video.dataset.subtitle) : '');
if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = playlist;
else if (window.Hls?.isSupported()) {
  const player = new window.Hls({ enableWorker: false });
  player.loadSource(playlist);
  player.attachMedia(video);
  player.on(window.Hls.Events.ERROR, (_, event) => {
    if (event.fatal)
      document.querySelector('[role=status]').textContent =
        'Playback unavailable. Reopen the screening link to check access.';
  });
} else
  document.querySelector('[role=status]').textContent = 'Open this screening in a browser with HLS playback.';
