import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {liveStation, publicProgram} from '../docs/program.js';
import {EPOCH, createStation} from '../docs/schedule.js';
import worker from '../worker/index.js';
// Exercise changes without depending on private media or the current release.
const tracks = Array.from({length:125}, (_,i)=>({
  id:(i + 1).toString(16).padStart(32,'0'), artist:'Test artist', title:'Test '+i,
  ms:55000+i*185, bytes:64000+i*100, md5:'f'.repeat(32), wave:'u'.repeat(180)
}));
const files = Object.fromEntries(tracks.map(t=>[t.id+'.mp3',[t.bytes,t.md5]]));
const program = {schema:1,epoch:EPOCH,revision:'a'.repeat(32),tracks};

const station = createStation(tracks);
const ids = slots => slots.map(s => s.track.id);

test('catalog, waveform, and public media allowlist agree', () => {
  assert.equal(station.count, 125);
  assert.equal(station.length, tracks.reduce((t,x)=>t+x.ms,0));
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
  async get(key, {range} = {}) {
    if (key === 'station/v1.json') return {size:55000, json:async()=>program};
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
  assert.equal((await send(path,{},'GET',{get:async key=>key==='station/v1.json'?mock.get(key):null})).status,404);
  const r = await send('/clock');
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert(Math.abs(Date.now()-(await r.json()).now)<1000);
});

test('the program is projected, read-only, and supports lightweight version checks', async () => {
  const extra = {...program, notes:'private', tracks:tracks.map(t=>({...t, filename:'never'}))};
  const origin = {get:async()=>({size:1000, json:async()=>extra})};
  const r = await send('/program',{},'GET',origin);
  assert.deepEqual(await r.json(),program);
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal((await send('/program?known='+program.revision)).status,204);
  assert.equal((await send('/program',{'If-None-Match':r.headers.get('ETag')})).status,304);
  assert.equal((await send('/program',{},'POST')).status,405);
  assert.equal((await send('/station/v1.json')).status,404);
  assert.equal((await send('/program',{},'HEAD')).body,null);
  const disabled = {get:async key=>{
    assert.equal(key,'station/v1.json');
    return {size:64000,json:async()=>({...program,tracks:tracks.slice(1)})};
  }};
  assert.equal((await send(path,{},'GET',disabled)).status,404);
  assert.equal((await send(path,{},'HEAD',disabled)).status,404);
});

test('credit changes update the visible slot without shifting the music', () => {
  const live = liveStation();
  assert.equal(live.count,0);
  live.replace(program);
  const now = EPOCH + 42893221;
  const before = live.at(now);
  const edit = structuredClone(program);
  edit.revision = 'b'.repeat(32);
  edit.tracks.find(t=>t.id===before.track.id).title = 'Corrected title';
  assert(live.replace(edit));
  assert.equal(live.at(now).start,before.start);
  assert.equal(live.at(now).track.id,before.track.id);
  assert.equal(live.at(now).track.title,'Corrected title');
  assert(!live.replace(edit));
  assert.throws(()=>live.replace({...edit,tracks:[]}));
  assert.throws(()=>publicProgram({...edit,tracks:[...tracks,tracks[1]]}));
  assert.equal(live.at(now).track.title,'Corrected title');
});
