const video = document.querySelector('video');
const playbackStatus = document.querySelector('[role=status]');
const session = video.dataset.session;
const expires = Number(video.dataset.deadline);
const prefix = 'stream-screen-resume';
const resumeKey = prefix + ':' + session + ':' + video.dataset.member;
let saved;
let closed = false;
function clearPositions() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const entry = JSON.parse(localStorage.getItem(key));
      if (entry?.expires <= Date.now() || (closed && entry?.session === session)) localStorage.removeItem(key);
    }
  } catch {}
}
clearPositions();
try {
  // An unfinished screening may still have its old, unscoped bookmark.
  const previousKey = prefix + (video.dataset.member ? '-' + video.dataset.member : '');
  const previous = JSON.parse(localStorage.getItem(resumeKey) ?? localStorage.getItem(previousKey));
  if (previous?.session === session && previous.expires > Date.now()) {
    saved = { ...previous, expires };
    if (localStorage.getItem(resumeKey) === null) {
      localStorage.setItem(resumeKey, JSON.stringify(saved));
      localStorage.removeItem(previousKey);
    }
  }
} catch {}
video.addEventListener(
  'loadedmetadata',
  () => {
    if (saved?.position > 0 && saved.position < video.duration) video.currentTime = saved.position;
  },
  { once: true }
);
function endSession() {
  closed = true;
  clearPositions();
}
document.querySelector('form[action$="/forget"]')?.addEventListener('submit', endSession);
const checkpoint = {
  read: () => saved?.report,
  write(session, report, ended) {
    try {
      if (closed || Date.now() >= expires || ended) localStorage.removeItem(resumeKey);
      else if (video.readyState >= 1) {
        saved = { session, report, position: video.currentTime, expires };
        localStorage.setItem(resumeKey, JSON.stringify(saved));
      }
    } catch {}
  }
};
async function post(action, fields) {
  try {
    await fetch(new URL(action, location.href), {
      method: 'POST', keepalive: true, body: new URLSearchParams({ session, ...fields }),
      signal: AbortSignal.timeout?.(5000)
    });
  } catch { /* Playback stays available when reporting or the network is unavailable. */ }
}

let finalReport;
import('./audience.js').then(({ observeAudience }) => {
  observeAudience(video, (report, ended) => {
    const sent = post('progress', { report: JSON.stringify(report) });
    if (ended) finalReport = sent;
  }, () => session, checkpoint);
}).catch(() => {
  // Resume locally even when the reporting module didn't load.
  const save = () => checkpoint.write(session, saved?.report, video.ended);
  video.addEventListener('pause', save);
  window.addEventListener('pagehide', save);
});

video.addEventListener('ended', async () => {
  checkpoint.write(session, undefined, true);
  if (video.dataset.next) {
    location.assign(video.dataset.next);
    return;
  }
  endSession();
  video.controls = false;
  playbackStatus.textContent = 'Screening complete.';
  // Finalize the admission separately. Never send watch data to the access endpoint.
  await finalReport;
  await post('finish');
  const back = document.createElement('a');
  back.href = video.dataset.home;
  back.textContent = 'Return to screening';
  playbackStatus.replaceChildren('Screening complete. ', back);
});
function playbackUnavailable() {
  playbackStatus.textContent =
    'We couldn\'t play the video. Reopen your screening link to check access.';
}
video.addEventListener('error', playbackUnavailable);
const playlist =
  video.dataset.media + 'index.m3u8' + (video.dataset.subtitle ? '?subtitle=' + encodeURIComponent(video.dataset.subtitle) : '');
if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = playlist;
else if (window.Hls?.isSupported()) {
  const player = new window.Hls({ enableWorker: false });
  player.loadSource(playlist);
  player.attachMedia(video);
  player.on(window.Hls.Events.ERROR, (_, event) => {
    if (event.fatal) playbackUnavailable();
  });
} else
  playbackStatus.textContent = 'This browser can\'t play the video. Try opening your screening link in another browser.';
