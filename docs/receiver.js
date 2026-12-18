const origin = 'https://ftf-radio.supamalaman.workers.dev';
const source = slot => origin + '/radio/' + slot.track.id + '.mp3';

export function makeClock() {
  let difference = 0;
  let active = false;
  let measuredAt = 0;
  const now = () => Date.now() + difference;
  async function calibrate(force = false) {
    if (active || (!force && Math.abs(Date.now() - measuredAt) < 30 * 60 * 1000)) return;
    active = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 4800);
    try {
      const start = performance.now();
      const res = await fetch(origin + '/clock', {cache: 'no-store', signal: abort.signal});
      if (!res.ok) return;
      const server = await res.json();
      const roundTrip = performance.now() - start;
      if (roundTrip < 3000 && Number.isSafeInteger(server.now)) {
        difference = Math.round(server.now + roundTrip / 2 - Date.now());
      }
    } catch { /* Keep the last correction, or the device time on the first visit. */ }
    finally {
      measuredAt = Date.now();
      active = false;
      clearTimeout(timer);
    }
  }
  return {now, calibrate};
}

// Reuse one audio element across handoffs so a single gesture can start a
// long session. Local UI state never controls which recording is on air.
export function receiver(audio, station, clock, update) {
  let wanted = false;
  let waitingForNetwork = false;
  let activeStart = null, activeId = null;
  let state = 'idle';
  let generation = 0;
  let attempts = 0;
  let watchdog, retry, boundary;
  let nextFile = null, localURL = null;
  let lastOffsetCheck = 0;

  function stateOf(value, message = '') {
    state = value;
    update(value, message);
    if (navigator.mediaSession) {
      navigator.mediaSession.playbackState = value === 'playing' ? 'playing' : 'paused';
    }
  }

  function discard() {
    if (nextFile) nextFile.abort.abort();
    nextFile = null;
  }

  function releaseURL() {
    if (localURL) URL.revokeObjectURL(localURL);
    localURL = null;
  }

  function reset() {
    waitingForNetwork = false;
    generation++;
    clearTimeout(watchdog);
    clearTimeout(boundary);
    clearTimeout(retry);
    retry = null;
    activeStart = null;
  }

  function stop(message = '') {
    wanted = false;
    reset();
    discard();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    releaseURL();
    stateOf(message ? 'error' : 'idle', message);
  }

  // Preload only the next mix, during the last few seconds of listening.
  // If the transfer is late, use the ordinary streaming path at the boundary.
  async function warm(slot) {
    if (nextFile || navigator.connection?.saveData || !navigator.onLine) return;
    const next = station.relative(slot, 1);
    const item = {id: next.track.id, start: next.start, abort: new AbortController(), blob: null};
    nextFile = item;
    try {
      const response = await fetch(source(next), {signal: item.abort.signal});
      const bytes = Number(response.headers.get('Content-Length'));
      if (!response.ok || !bytes || bytes > 12_000_000) {
        await response.body?.cancel();
        return;
      }
      const blob = await response.blob();
      if (item === nextFile && blob.size === bytes && blob.type.startsWith('audio/')) item.blob = blob;
    } catch { /* No preload is needed for normal playback. */ }
  }

  function trouble(token, blocked = false) {
    if (!wanted || token !== generation || retry || waitingForNetwork) return;
    if (navigator.onLine === false) {
      reset();
      waitingForNetwork = true;
      discard();
      stateOf('loading', 'Offline. The station will rejoin live when your connection returns.');
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      releaseURL();
      return;
    }
    if (blocked) return stop('Playback needs a new tap. Press Retry to rejoin live.');
    if (++attempts > 3) {
      stop('The audio connection dropped. Check your connection and press Retry to rejoin live.');
      return;
    }
    clearTimeout(watchdog);
    stateOf('loading', 'Reconnecting to the station…');
    retry = setTimeout(() => {
      retry = null;
      if (wanted && token === generation) join();
    }, 800 * 2 ** (attempts - 1));
  }

  function align(tolerance) {
    const now = clock.now();
    const slot = station.at(now);
    if (!wanted || slot.start !== activeStart || audio.readyState < 1 || audio.seeking) return;
    const seconds = (now - slot.start) / 1000;
    if (Math.abs(audio.currentTime - seconds) > tolerance && seconds < audio.duration - 0.05) {
      try { audio.currentTime = seconds; } catch { /* Retry on the next timeupdate. */ }
    }
  }

  function setBoundary(slot) {
    clearTimeout(boundary);
    boundary = setTimeout(() => {
      if (!wanted) return;
      if (clock.now() >= slot.end) join();
      else setBoundary(slot);
    }, Math.max(1, slot.end - clock.now()));
  }

  function join() {
    reset();
    wanted = true;
    const token = generation;
    const now = clock.now();
    const slot = station.at(now);
    activeStart = slot.start;
    activeId = slot.track.id;
    const ready = nextFile?.start === slot.start && nextFile.id === slot.track.id ? nextFile.blob : null;
    discard();
    releaseURL();
    if (ready) localURL = URL.createObjectURL(ready);
    stateOf('loading');
    audio.src = localURL || source(slot);
    const offset = (now - slot.start) / 1000;
    if (offset > 0.1) {
      try { audio.currentTime = offset; } catch { /* Older WebKit requires metadata first. */ }
    }
    setBoundary(slot);
    watchdog = setTimeout(() => trouble(token), 13000);
    // No await before play. A mobile browser must see the original tap.
    audio.play().catch(err => {
      if (token === generation && wanted) trouble(token, err.name === 'NotAllowedError');
    });
  }

  function tick() {
    if (!wanted) return;
    if (waitingForNetwork) {
      if (navigator.onLine) { attempts = 0; join(); }
      return;
    }
    const now = clock.now();
    const slot = station.at(now);
    if (slot.start !== activeStart || slot.track.id !== activeId) {
      attempts = 0;
      join();
      return;
    }
    if (state !== 'playing') return;
    if (slot.end - now <= 15000) void warm(slot);
    if (Math.abs(now - lastOffsetCheck) > 3500) {
      lastOffsetCheck = now;
      align(0.85);
    }
  }

  audio.addEventListener('loadedmetadata', () => align(0.12));
  audio.addEventListener('playing', () => {
    if (!wanted || waitingForNetwork || audio.paused) return;
    clearTimeout(retry);
    clearTimeout(watchdog);
    retry = null;
    attempts = 0;
    align(0.24);
    stateOf('playing');
    tick();
  });
  audio.addEventListener('timeupdate', tick);
  audio.addEventListener('error', () => {
    if (audio.error && audio.hasAttribute('src')) trouble(generation);
  });
  audio.addEventListener('waiting', () => {
    if (!wanted || state !== 'playing') return;
    const token = generation;
    clearTimeout(watchdog);
    watchdog = setTimeout(() => trouble(token), 8500);
    stateOf('loading');
  });
  audio.addEventListener('ended', () => {
    if (!wanted || !audio.ended) return;
    const slot = station.at(clock.now());
    if (slot.start !== activeStart) join();
    else if (slot.end - clock.now() < 500) setBoundary(slot);
    else trouble(generation);
  });
  audio.addEventListener('pause', () => {
    // Headsets and operating systems can suspend the element themselves.
    if (wanted && audio.paused && !audio.ended && !audio.error && state === 'playing') stop();
  });
  addEventListener('online', () => {
    if (wanted && state === 'loading') {
      attempts = 0;
      join();
    }
  });
  if (navigator.mediaSession) {
    const actions = {
      play: () => { if (!wanted) { attempts = 0; join(); } },
      pause: () => stop(), stop: () => stop(),
      seekbackward: null, seekforward: null, seekto: null, nexttrack: null, previoustrack: null
    };
    for (const [name, handler] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* Optional controls. */ }
    }
  }

  return {
    tick,
    toggle() {
      if (wanted) stop();
      else { attempts = 0; join(); }
    }
  };
}
