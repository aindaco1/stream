// MediaElement.played excludes gaps from seeks. Combine ranges across source
// changes so resuming a cut or switching caption tracks preserves coverage.
export function observeAudience(video, send, currentId, checkpoint) {
  let id, sequence, elapsed, since, firstAttempt, firstFrame, stalls, failed, lastFlush, ranges, interval;
  function sync() {
    const next = currentId();
    if (next !== id) {
      const saved = next && checkpoint?.read(next);
      id = next;
      sequence = saved?.seq || 0;
      elapsed = saved?.seconds || 0;
      ranges = saved?.ranges || [];
      firstFrame = saved?.startup ?? undefined;
      stalls = saved?.stalls || 0;
      failed = saved?.failed || false;
      firstAttempt = since = undefined;
      lastFlush = 0;
      interval = 5000;
    }
    return Boolean(id);
  }
  function stopClock() {
    if (since !== undefined) elapsed += (performance.now() - since) / 1000;
    since = undefined;
  }
  function flush(ended = false) {
    if ((!ended && video.ended) || !sync() || (!failed && firstFrame === undefined)) return;
    const duration = Math.ceil(
      Number.isFinite(video.duration) ? video.duration : Number(video.dataset.duration)
    );
    if (!duration || duration > 14401) return;
    const combined = [...ranges];
    for (let i = 0; i < video.played.length; i++) combined.push([video.played.start(i), video.played.end(i)]);
    ranges = [];
    for (const pair of combined.sort((a, b) => a[0] - b[0])) {
      const last = ranges.at(-1);
      if (last && last[1] >= pair[0]) last[1] = Math.max(last[1], pair[1]);
      else ranges.push([...pair]);
    }
    const bins = new Set();
    let covered = 0;
    for (const [start, end] of ranges) {
      covered += end - start;
      for (let bin = Math.floor(start / 15); bin < Math.ceil(end / 15) && bin < 960; bin++) bins.add(bin);
    }
    const report = {
      seq: ++sequence,
      seconds: Math.floor(elapsed + (since === undefined ? 0 : (performance.now() - since) / 1000)),
      duration,
      covered: Math.min(duration, Math.floor(covered)),
      bins: [...bins],
      startup: firstFrame ?? null,
      stalls,
      failed
    };
    checkpoint?.write(id, { ...report, ranges }, ended);
    // Send an early sample for short visits, then keep the usual 30-second cadence.
    if (report.covered || report.seconds) interval = 30000;
    send(report, ended);
    lastFlush = performance.now();
  }
  video.addEventListener('play', () => {
    if (sync()) firstAttempt ??= performance.now();
  });
  function playing() {
    if (sync()) {
      firstFrame ??= Math.round(performance.now() - (firstAttempt ?? performance.now()));
      since ??= performance.now();
      flush();
    }
  }
  video.addEventListener('playing', playing);
  if (!video.paused && !video.ended && video.readyState >= 3) playing();
  video.addEventListener('waiting', () => {
    if (sync() && since !== undefined) {
      stopClock();
      stalls++;
    }
  });
  video.addEventListener('pause', () => {
    stopClock();
    flush();
  });
  video.addEventListener('seeking', stopClock);
  video.addEventListener(
    'ended',
    () => {
      stopClock();
      flush(true);
    },
    true
  );
  video.addEventListener('error', () => {
    if (sync()) {
      failed = true;
      stopClock();
      flush();
    }
  });
  video.addEventListener('timeupdate', () => {
    if (since !== undefined && performance.now() - lastFlush >= interval) flush();
  });
  window.addEventListener('online', () => flush());
  window.addEventListener('pagehide', () => flush());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
}
