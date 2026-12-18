import {liveStation} from './program.js';
import {display} from './display.js';
import {makeClock, receiver} from './receiver.js';

const $ = id => document.getElementById(id);
const audio = $('audio'), volume = $('volume'), mute = $('mute'), toggle = $('tune');
const clock = makeClock();
const station = liveStation();
const render = display(station);
const radio = receiver(audio, station, clock, (state, message) => {
  document.body.dataset.state = state;
  toggle.querySelector('span').textContent = {idle:'Tune in', playing:'Stop', loading:'Cancel', error:'Retry'}[state];
  $('status').textContent = {idle:'24/7', playing:'Listening', loading:'Tuning…', error:'Offline'}[state];
  $('notice').textContent = message;
});

function refresh() {
  if (!station.count) return;
  const now = clock.now();
  if (!document.hidden) render(now);
  radio.tick();
}
let loadingProgram = false;
let retryProgram;
async function readProgram() {
  if (loadingProgram) return;
  loadingProgram = true;
  clearTimeout(retryProgram);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8500);
  const first = !station.count;
  if (first) {
    toggle.disabled = true;
    toggle.querySelector('span').textContent = 'Loading';
    $('next').disabled = $('recent').disabled = true;
  }
  try {
    const url = new URL('https://ftf-radio.supamalaman.workers.dev/program');
    if (station.revision) url.searchParams.set('known',station.revision);
    const res = await fetch(url, {cache:'no-store', signal:abort.signal});
    if (!first && res.status === 204) return;
    if (!res.ok) throw new Error('Unavailable');
    if (station.replace(await res.json())) {
      $('count').textContent = station.count + ' tracks';
      if (first) {
        toggle.disabled = $('next').disabled = $('recent').disabled = false;
        toggle.querySelector('span').textContent = 'Tune in';
        $('notice').textContent = '';
      }
      refresh();
    }
  } catch {
    // A transient catalog outage must not interrupt a buffered show.
    if (!station.count) {
      toggle.disabled = false;
      toggle.querySelector('span').textContent = 'Retry';
      $('notice').textContent = 'Could not load the station. Check your connection and press Retry.';
    }
    retryProgram = setTimeout(readProgram, 15000);
  } finally {
    clearTimeout(timer);
    loadingProgram = false;
  }
}
function sync(force) {
  refresh();
  clock.calibrate(force).then(refresh);
  void readProgram();
}
sync(true);
toggle.onclick = () => {
  if (!station.count) return sync(true);
  radio.toggle();
  refresh();
};
setInterval(refresh, 250);
setInterval(() => { if (!document.hidden || !audio.paused) sync(false); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(true); });
addEventListener('pageshow', e => { if (e.persisted) sync(true); });
addEventListener('online', () => sync(true));

let previous = 75;
try {
  const stored = localStorage.getItem('ftf.level');
  if (stored !== null && /^\d{1,3}$/.test(stored) && Number(stored) <= 100) volume.value = stored;
} catch { /* Private browsing without storage still plays. */ }

// iOS can reserve volume for its hardware keys. Keep the mute key active there.
audio.volume = 0.75;
const systemLevel = Math.abs(audio.volume - 0.75) > 0.01;
if (systemLevel) {
  document.querySelector('.dial').hidden = true;
  document.querySelector('.loudness').classList.add('device');
}

function level(value, save = true) {
  const v = Math.min(100, Math.max(0, Math.round(value)));
  if (v) previous = v;
  if (!systemLevel) audio.volume = v / 100;
  audio.muted = !v;
  volume.value = String(v);
  volume.setAttribute('aria-valuetext', v ? v + ' percent' : 'Muted');
  $('volume-text').textContent = systemLevel ? (v ? 'Device' : 'Muted') : v + '%';
  $('knob').style.setProperty('--angle', (v * 2.7 - 135) + 'deg');
  mute.setAttribute('aria-pressed', String(v === 0));
  mute.title = v ? 'Mute (M)' : 'Unmute (M)';
  mute.setAttribute('aria-label', v ? 'Mute' : 'Unmute');
  if (save) {
    try { localStorage.setItem('ftf.level',String(v)); } catch { /* Optional */ }
  }
}
level(Number(volume.value), false);
volume.oninput = () => level(Number(volume.value));
mute.onclick = () => level(audio.muted ? previous : 0);

// Keep native range keyboard semantics. The visible knob also supports
// relative dragging, an absolute tap around the rim, and a mouse wheel.
let drag;
volume.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  volume.focus({preventScroll:true});
  volume.setPointerCapture(event.pointerId);
  drag = {id:event.pointerId, x:event.clientX, y:event.clientY, v:Number(volume.value), moved:false};
});
volume.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  const dx = event.clientX - drag.x, dy = drag.y - event.clientY;
  if (Math.abs(dx)+Math.abs(dy) > 3) drag.moved = true;
  if (drag.moved) level(drag.v + (dx + dy) * 0.7);
});
volume.addEventListener('pointerup', event => {
  if (event.pointerId !== drag?.id) return;
  if (!drag.moved) {
    const r = volume.getBoundingClientRect();
    const dx = event.clientX - r.left - r.width/2, dy = event.clientY - r.top - r.height/2;
    if (Math.hypot(dx,dy) >= 5) level((Math.atan2(dx,-dy) * 180/Math.PI + 135) / 2.7);
  }
  drag = null;
});
volume.addEventListener('lostpointercapture', () => { drag = null; });
volume.addEventListener('wheel', event => {
  if (!event.deltaY || event.ctrlKey) return;
  event.preventDefault();
  level(Number(volume.value) - Math.sign(event.deltaY) * 3);
}, {passive:false});

addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key.toLowerCase() === 'm') { event.preventDefault(); mute.click(); }
  if (event.target.closest('button,input,a,[contenteditable]')) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    toggle.click();
  }
});

let copyTimer;
$('share').addEventListener('click', async () => {
  const url = document.querySelector('link[rel=canonical]').href;
  try {
    await navigator.clipboard.writeText(url);
    clearTimeout(copyTimer);
    $('share-label').textContent = 'Copied!';
    $('share').dataset.copied = '1';
    copyTimer = setTimeout(() => {
      $('share-label').textContent = 'Copy link';
      delete $('share').dataset.copied;
    },2200);
  } catch {
    window.prompt('Copy this station link', url);
  }
});
