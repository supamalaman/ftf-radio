import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {tracks} from '../docs/catalog.js';
import {EPOCH, createStation} from '../docs/schedule.js';
import worker from '../worker/index.js';
import files from '../worker/files.json' with {type: 'json'};

const station = createStation(tracks);
const ids = slots => slots.map(s => s.track.id);

test('catalog, waveform, and public media allowlist agree', () => {
  assert.equal(station.count, 125);
  assert.equal(station.length, 18745241);
  assert.equal(Object.keys(files).length, tracks.length);
  for (const t of tracks) {
    assert.match(t.id, /^[a-f0-9]{32}$/);
    assert.match(t.wave, /^[0-9a-z]{180}$/);
    assert(t.title && t.artist && t.ms > 45000);
    const [size, md5] = files[t.id + '.mp3'];
    assert(size > 0);
    assert.match(md5, /^[a-f0-9]{32}$/);
  }
});

test('one full set per shuffle, unique orders, different openers, no short repeats', () => {
  const distinct = new Set();
  const other = createStation(tracks);
  const sorted = tracks.map(t => t.id).sort();
  for (let c = -250; c < 1750; c++) {
    const list = station.rotation(c), next = station.rotation(c + 1);
    assert.deepEqual(ids(list).sort(), sorted);
    assert.notEqual(list[0].track.id, next[0].track.id);
    assert.equal(new Set(ids(list.slice(-10).concat(next.slice(0,10)))).size, 20);
    distinct.add(createHash('sha256').update(ids(list).join()).digest('hex'));
    if (c % 11 === 0) assert.deepEqual(ids(other.rotation(c)), ids(list));
  }
  assert.equal(distinct.size, 2000);
});

test('two independent listeners agree across joins, sleeps, track and set boundaries', () => {
  const other = createStation(tracks);
  for (const c of [-252, -1, 0, 1, 124, 125, 3491]) {
    const list = station.rotation(c);
    assert.equal(list[0].start, EPOCH + c * station.length);
    for (const s of list) {
      assert.equal(s.end - s.start, s.track.ms);
      assert.deepEqual(station.relative(s,-1), other.at(s.start-1));
      assert.deepEqual(s, other.at(s.start));
      assert.deepEqual(s, other.at(s.end-1));
      assert.deepEqual(station.relative(s,1), other.at(s.end));
    }
  }
});

test('short lists handle the boundary without recursion', () => {
  for (let n = 3; n < 38; n++) {
    const short = createStation(tracks.slice(0,n));
    for (let c = -10; c < 55; c++) {
      assert.equal(new Set(ids(short.rotation(c))).size, n);
      assert.notEqual(short.rotation(c).at(-1).track.id,short.rotation(c+1)[0].track.id);
    }
  }
  assert.throws(() => createStation([tracks[0],tracks[0],tracks[1]]));
});

const file = Object.keys(files)[0], path = '/radio/' + file;
const [size,etag] = files[file];
const mock = {
  async head(key) { assert.equal(key, 'radio/' + file); return {size,etag}; },
  async get(key, {range}) {
    const meta = await this.head(key);
    return {...meta, body: new Uint8Array(range?.length ?? size)};
  }
};
const send = (route, headers = {}, method='GET', AUDIO=mock) =>
  worker.fetch(new Request('https://radio.example' + route, {headers, method}), {AUDIO});

test('stream, seek, conditional headers, suffix and open ranges', async () => {
  for (const [header, start, end] of [
    ['bytes=0-1',0,1], ['bytes=350-449',350,449], ['bytes=-9',size-9,size-1],
    ['bytes='+(size-11)+'-',size-11,size-1], ['bytes=0-'+size,0,size-1]
  ]) {
    const r = await send(path, {Range:header});
    assert.equal(r.status,206);
    assert.equal(r.headers.get('Content-Range'),'bytes '+start+'-'+end+'/'+size);
    assert.equal((await r.arrayBuffer()).byteLength,end-start+1);
  }
  for (const header of ['bytes=-0','bytes=-','bytes=2-1','bytes='+size+'-','bytes=0-3,7-9']) {
    assert.equal((await send(path,{Range:header})).status,416);
  }
  const head = await send(path,{},'HEAD');
  assert.equal(head.headers.get('Content-Type'),'audio/mpeg');
  assert.equal(head.headers.get('Content-Length'),String(size));
  assert.equal(head.body,null);
  assert.equal((await send(path,{'If-None-Match':head.headers.get('ETag')})).status,304);
  assert.equal((await send(path,{'If-Range':'"stale"',Range:'bytes=0-1'})).status,200);
  assert.equal((await send(path,{},'OPTIONS')).status,204);
});

test('only published paths, GET and HEAD can fetch audio', async () => {
  for (const bad of ['/', '/radio/', '/files.json', '/radio/'+'0'.repeat(32)+'.mp3',path+'.bak']) {
    assert.equal((await send(bad)).status,404);
  }
  assert.equal((await send(path,{},'PUT')).status,405);
  assert.equal((await send(path,{},'GET',{get:async()=>null})).status,404);
  const r = await send('/clock');
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert(Math.abs(Date.now()-(await r.json()).now)<1000);
});
