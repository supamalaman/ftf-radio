import {randomFor} from './schedule.js';

const $ = id => document.getElementById(id);
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Pacific/Honolulu', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const elapsed = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');

// Ink combinations for the paper inserts, in the same order as the paint
// variables below. The shuffle number changes the print run for each song.
const inks = [
  ['#f8e7bd','#ffbe38','#f57821','#c92e24'],
  ['#f8e4b9','#f9a632','#ef5730','#922b44'],
  ['#fae8b7','#5bc3ac','#248b8f','#23445e'],
  ['#f8e8cf','#f57c80','#c23d65','#51365d'],
  ['#fff0bf','#faba36','#e47730','#14636a'],
  ['#f2dba6','#ff713e','#be3431','#432b37'],
  ['#fbe8c3','#74b6d4','#2768a5','#263762'],
  ['#fcdcb0','#fc9950','#d14957','#763063']
];
function tape(node, slot) {
  const value = parseInt(slot.track.id.slice(0, 8), 16);
  const pattern = randomFor(value ^ Math.imul(0x5ac3171, slot.cycle + 1));
  const palette = inks[(value + slot.cycle * 3) & 7];
  ['--paper', '--ink1', '--ink2', '--ink3'].forEach((key,i) => node.style.setProperty(key,palette[i]));
  if (node.id) node.dataset.pattern = String(Math.floor(pattern() * 4));
}

export function display(station) {
  let current, lastSecond = -1, recent = false, expanded = false;
  let waveData = [], lastX = -1, lastProgress = 0;
  const wave = $('wave');
  const ctx = wave.getContext('2d');
  const meter = [...document.querySelectorAll('.meter i')];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const cassette = $('cassette');

  function log() {
    const rows = document.createDocumentFragment();
    for (let i = 1; i <= (expanded ? 15 : 5); i++) {
      const slot = station.relative(current, recent ? -i : i);
      const {track, start} = slot;
      const row = document.createElement('li');
      const when = document.createElement('time');
      when.textContent = time.format(start).slice(0,5);
      when.dateTime = new Date(start).toISOString();
      when.title = time.format(start) + ' HST';
      const icon = document.createElement('i');
      icon.className = 'mini';
      icon.setAttribute('aria-hidden','true');
      tape(icon, slot);
      const song = document.createElement('b');
      song.textContent = track.title;
      const artist = document.createElement('span');
      artist.textContent = track.artist;
      const duration = document.createElement('time');
      duration.textContent = elapsed(track.ms);
      duration.dateTime = 'PT' + Math.floor(track.ms / 1000) + 'S';
      row.append(when, icon, song, artist, duration);
      rows.append(row);
    }
    $('lineup').replaceChildren(rows);
    $('lineup').setAttribute('aria-label', recent ? 'Recently played' : 'Up next');
    $('next').setAttribute('aria-pressed', String(!recent));
    $('recent').setAttribute('aria-pressed', String(recent));
    $('more').hidden = false;
    $('more').setAttribute('aria-expanded', String(expanded));
    $('more').querySelector('span').textContent = expanded ? 'Show less' : 'Show more';
  }

  $('next').onclick = () => { recent = false; log(); };
  $('recent').onclick = () => { recent = true; log(); };
  $('more').onclick = () => {
    expanded = !expanded;
    log();
    if (!expanded) $('more').scrollIntoView({block: 'nearest'});
  };

  function measure() {
    if (!current) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    wave.width = Math.round(wave.clientWidth * ratio);
    wave.height = Math.round(wave.clientHeight * ratio);
    const peaks = Array.from(current.track.wave, s => parseInt(s, 36));
    const count = Math.max(1, Math.min(peaks.length, Math.floor(wave.clientWidth / 3.6)));
    waveData = Array.from({length: count}, (_, i) => {
      const slice = peaks.slice(Math.floor(i * peaks.length / count), Math.floor((i+1) * peaks.length / count));
      return Math.max(...slice) / 35;
    });
    lastX = -1;
    draw(lastProgress, lastProgress * current.track.ms);
    const title = $('title');
    title.style.fontSize = '';
    const em = parseFloat(getComputedStyle(title).fontSize);
    title.style.whiteSpace = 'nowrap';
    const fit = Math.floor(em * title.clientWidth / title.scrollWidth);
    title.style.whiteSpace = '';
    if (fit < em) title.style.fontSize = Math.max(22,fit) + 'px';
    if (title.offsetHeight > em * 1.1) title.style.fontSize = Math.max(22, Math.floor(em * .64)) + 'px';
  }

  function draw(progress, ms) {
    lastProgress = progress;
    const x = Math.round(wave.width * progress);
    if (lastX !== x && waveData.length) {
      const step = wave.width / waveData.length;
      ctx.clearRect(0, 0, wave.width, wave.height);
      waveData.forEach((v,i) => {
        ctx.fillStyle = i * step <= x ? '#ffb450' : '#8e7753';
        const h = Math.max(2, Math.round(v * wave.height));
        ctx.fillRect(Math.floor(i * step), Math.floor((wave.height - h) / 2), Math.max(1, Math.round(.65 * step)), h);
      });
      $('needle').style.left = progress * 100 + '%';
      cassette.style.setProperty('--supply', Math.sqrt(1.35 - progress * 1.12).toFixed(3));
      cassette.style.setProperty('--takeup', Math.sqrt(.23 + progress * 1.12).toFixed(3));
      lastX = x;
    }
    const lit = document.body.dataset.state === 'playing' && !$('audio').muted;
    const level = waveData[Math.floor(progress * waveData.length)] || 0;
    meter.forEach((node,i) => {
      const flutter = motion.matches ? 0 : Math.sin(ms/127 + i*2) * .12;
      node.style.setProperty('--level', (lit ? Math.min(100,Math.max(3, (level+flutter-i*.08)*100)) : 0) + '%');
    });
  }

  function tune(slot) {
    const {track, index} = slot;
    current = slot;
    $('title').textContent = track.title;
    $('artist').textContent = track.artist;
    $('credit').textContent = track.credit || '';
    $('total').textContent = elapsed(track.ms);
    $('side').textContent = index < Math.ceil(station.count / 2) ? 'A' : 'B';
    $('number').textContent = '#' + String(index+1).padStart(3,'0');
    $('tape-id').textContent = 'HONOLULU • HI';
    tape(cassette, slot);
    document.title = track.title + ' — ' + track.artist + ' | FTF Radio';
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist, album: 'FTF Radio',
        artwork: [{src: new URL('assets/station.jpg', document.baseURI).href, type:'image/jpeg', sizes:'512x512'}]
      });
    }
    lastSecond = -1;
    log();
    measure();
  }

  new ResizeObserver(measure).observe(wave);
  document.fonts.ready.then(measure);
  return now => {
    const slot = station.at(now);
    if (slot.start !== current?.start) tune(slot);
    const offset = now - slot.start;
    const second = Math.floor(now / 1000);
    if (lastSecond !== second) {
      $('clock').textContent = time.format(now) + ' HST';
      $('clock').dateTime = new Date(now).toISOString();
      lastSecond = second;
    }
    const value = elapsed(offset);
    if ($('elapsed').textContent !== value) $('elapsed').textContent = value;
    draw(offset / slot.track.ms, offset);
  };
}
