import { observeAudience } from './audience.js';
const video = document.querySelector('video');
const progress = new URL('progress', location.href);
const resumeKey = 'stream-screen-resume' + (video.dataset.member ? '-' + video.dataset.member : '');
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
      if (video.dataset.next) {
        location.assign(video.dataset.next);
        return;
      }
      video.controls = false;
      const back = document.createElement('a');
      back.href = video.dataset.home;
      back.textContent = 'Return to screening';
      document.querySelector('[role=status]').replaceChildren('Screening complete. ', back);
    }
  },
  () => video.dataset.session,
  checkpoint
);
function playbackUnavailable() {
  document.querySelector('[role=status]').textContent =
    'We couldn\'t play the video. Reopen your screening link to check access.';
}
video.addEventListener('error', playbackUnavailable);
const playlist =
  'index.m3u8' + (video.dataset.subtitle ? '?subtitle=' + encodeURIComponent(video.dataset.subtitle) : '');
if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = playlist;
else if (window.Hls?.isSupported()) {
  const player = new window.Hls({ enableWorker: false });
  player.loadSource(playlist);
  player.attachMedia(video);
  player.on(window.Hls.Events.ERROR, (_, event) => {
    if (event.fatal) playbackUnavailable();
  });
} else
  document.querySelector('[role=status]').textContent = 'This browser can\'t play the video. Try opening your screening link in another browser.';
