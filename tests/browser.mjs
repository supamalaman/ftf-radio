// The static page and public media must already be reachable. No real profile
// is used. The track and schedule tested here are the ones sent to listeners.
import assert from 'node:assert/strict';
import {chromium, webkit} from 'playwright-core';
import {AxeBuilder} from '@axe-core/playwright';
import {createStation} from '../docs/schedule.js';
import {publicProgram} from '../docs/program.js';

const url = process.env.SITE || 'http://127.0.0.1:8096/';
const apple = process.env.ENGINE === 'webkit';
const browser = apple ? await webkit.launch() : await chromium.launch({
  executablePath:process.env.FTF_CHROME, args:['--mute-audio','--disable-background-networking']
});
const endpoint = 'https://ftf-radio.supamalaman.workers.dev/program';
const program = publicProgram(await (await fetch(endpoint)).json());
const station = createStation(program.tracks,program.epoch);
const problems = [];
const waitForState = (p, state, timeout=14000) =>
  p.waitForFunction(s => document.body.dataset.state === s, state, {timeout});
const get = p => p.evaluate(() => {
  const a = document.querySelector('audio');
  return {
    state:document.body.dataset.state, title:document.getElementById('title').textContent,
    position:a.currentTime, duration:a.duration, muted:a.muted, paused:a.paused, volume:a.volume,
    error:a.error?.message, src:a.getAttribute('src'), bytes:a.webkitAudioDecodedByteCount
  };
});
const waitForSound = async p => {
  try { await waitForState(p,'playing'); }
  catch (err) { console.error(await get(p)); throw err; }
  const start = await get(p);
  // WebKit can signal 'playing' while the initial seek is still settling.
  // Wait for decoded progress (or a handoff) rather than assuming a network speed.
  await p.waitForFunction(s => {
    const a = document.querySelector('audio');
    return !a.seeking && !a.paused && a.readyState >= 3 &&
      (a.currentTime > s.position + .55 || document.getElementById('title').textContent !== s.title);
  }, start, {timeout:6000});
  const end = await get(p);
  if (start.title === end.title) assert(end.position > start.position + .24, JSON.stringify(end));
  assert.equal(end.paused,false);
  assert(!end.error);
  return end;
};

try {
  const context = await browser.newContext({viewport:{width:1390,height:900},timezoneId:'Europe/London'});
  if (!apple) await context.grantPermissions(['clipboard-read','clipboard-write']);
  const p = await context.newPage();
  p.on('pageerror', err=>problems.push(err.message));
  p.on('response',r=>{if(r.status()>=400) problems.push(r.status()+' '+r.url());});
  await p.goto(url);
  await p.evaluate(()=>document.fonts.ready);
  await p.locator('#tune:enabled').waitFor();
  await p.waitForTimeout(700);
  const before = await get(p);
  assert.equal(before.state,'idle');
  assert.equal(before.src,null);
  assert.equal(before.paused,true);
  await p.keyboard.press('Enter');
  const live = await waitForSound(p);
  const slot = station.at(Date.now());
  if (slot.end - Date.now() > 1800 && Date.now()-slot.start > 2000) {
    assert.equal(live.title,slot.track.title);
    assert(Math.abs(live.position-(Date.now()-slot.start)/1000)<1.5);
    assert(Math.abs(live.duration - slot.track.ms/1000)<0.35);
  }
  // Simulate a publication in this isolated browser. The actual station
  // and all real listeners remain on the untouched release.
  const edited = structuredClone(program);
  edited.revision = '1'.repeat(32);
  for (const t of edited.tracks) t.title = 'Revised credit test';
  await p.route('**/program*',route=>route.fulfill({json:edited,headers:{'Access-Control-Allow-Origin':'*'}}));
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.waitForFunction(()=>document.querySelector('#title').textContent==='Revised credit test');
  const after = await get(p);
  if (slot.end-Date.now()>1500 && live.title===slot.track.title) {
    assert.equal(after.src,live.src);
    assert(after.position >= live.position-.25);
  }
  await p.unroute('**/program*');
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.waitForFunction(()=>document.querySelector('#title').textContent!=='Revised credit test');
  console.log('OK playlist refresh in an open tab without replacing the current song');
  await p.click('#mute');
  assert((await get(p)).muted);
  await p.keyboard.press('m');
  assert.equal((await get(p)).muted,false);
  if (await p.locator('#volume').isVisible()) {
    const box = await p.locator('#volume').boundingBox();
    const x = box.x + box.width/2, y = box.y + box.height/2;
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x-40,y,{steps:6});
    await p.mouse.up();
    const v = (await get(p)).volume;
    assert(v<.7 && v>.15,'dragged volume '+v);
    await p.locator('#volume').focus();
    await p.keyboard.press('ArrowUp');
    assert(Math.abs((await get(p)).volume-v-.01)<.001);
    await p.keyboard.press('Home');
    assert((await get(p)).muted);
    await p.keyboard.press('End');
    assert.equal((await get(p)).volume,1);
  }
  await p.click('#recent');
  let moment = new Date(await p.locator('#lineup time').first().getAttribute('datetime')).getTime();
  assert(moment < Date.now());
  await p.click('#more');
  assert.equal(await p.locator('#lineup li').count(),15);
  await p.click('#next');
  moment = new Date(await p.locator('#lineup time').first().getAttribute('datetime')).getTime();
  assert(moment > Date.now()-1000);
  await p.click('#more');
  await p.click('#tune');
  await waitForState(p,'idle');
  assert.equal((await get(p)).src,null);
  const saved = await p.locator('#volume').inputValue();
  await p.reload();
  assert.equal(await p.locator('#volume').inputValue(),saved);
  await p.click('#tune');
  await waitForSound(p);
  await p.click('#tune');
  if (!apple) {
    await p.click('#share');
    await p.waitForFunction(()=>document.querySelector('#share').dataset.copied==='1');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'https://supamalaman.github.io/ftf-radio/');
  }
  console.log('OK tune, clock, mute, volume, history, upcoming, stop, restore, rejoin');
  for (const [width,height] of [[1440,900],[1024,768],[820,1010],[746,760],[736,414],[667,375],[568,320],[500,820],[430,932],[390,844],[375,667],[360,640],[320,568]]) {
    await p.setViewportSize({width,height});
    await p.waitForTimeout(95);
    const layout = await p.evaluate(()=>{
      const box = id => document.querySelector(id).getBoundingClientRect();
      return {scrollWidth:document.body.scrollWidth, bottom:box('#tune').bottom,
        screen:box('.screen').right, limit:box('.deck').right, meter:box('.meter').width,
        overlaps: box('#tune').right>box('#mute').left};
    });
    const waveformDrawn = await p.locator('#wave').evaluate(canvas => {
      const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      return data.some(value => value > 0);
    });
    assert(waveformDrawn, 'waveform restored after resize to '+width);
    assert(layout.scrollWidth <= width && layout.bottom <= height+1 && layout.screen < layout.limit &&
      !layout.overlaps && layout.meter>24, width+' '+JSON.stringify(layout));
    if (process.env.SHOTS && [1440,746,568,500,390,320].includes(width)) {
      await p.screenshot({path:process.env.SHOTS+'/'+width+'.png',fullPage:true});
    }
    if ([390,1440].includes(width)) {
      const audit = await new AxeBuilder({page:p}).analyze();
      const issues = audit.violations.map(v=>[v.id,...v.nodes.map(n=>n.target+': '+n.failureSummary.slice(-190))]);
      assert.deepEqual(issues,[]);
    }
  }
  await p.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await p.locator('.reel').first().evaluate(n=>getComputedStyle(n).animationName),'none');
  assert.deepEqual(problems,[]);
  await context.close();
  console.log('OK 13 viewports, accessibility scans at 390 and 1440, reduced motion');

  // Run the real handoff over the shuffle boundary without waiting five hours.
  const phone = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const q = await phone.newPage();
  q.on('pageerror',err=>problems.push(err.message));
  const first = station.rotation(2)[0], last = station.relative(first,-1);
  await q.route('**/clock', route=>route.fulfill({json:{now:first.start-8500},headers:{'Access-Control-Allow-Origin':'*'}}));
  await q.goto(url);
  await q.waitForFunction(t=>document.querySelector('#title').textContent===t,last.track.title);
  await q.tap('#tune');
  await waitForSound(q);
  await q.waitForFunction(t=>document.querySelector('#title').textContent===t,first.track.title,{timeout:14000});
  const next = await waitForSound(q);
  assert.equal(next.title,first.track.title);
  assert(next.position<5);
  await q.tap('#tune');
  await q.unroute('**/clock');
  console.log('OK mobile tap and live full-rotation boundary',last.track.title,'→',next.title);

  // Keep the listening intent during an outage, even across the regular
  // retry deadline. Exercise both the browser network event and the media path.
  await q.route('**/radio/*.mp3',route=>route.abort('internetdisconnected'));
  await phone.setOffline(true);
  await q.tap('#tune');
  await q.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Offline'),null,{timeout:12000});
  await q.waitForTimeout(6100);
  assert.equal((await get(q)).state,'loading');
  await q.unroute('**/radio/*.mp3');
  await phone.setOffline(false);
  await waitForSound(q);
  await q.tap('#tune');
  console.log('OK offline wait, automatic reconnect to live audio');

  // Interrupt delivery before the first playable byte. The user can cancel
  // pending recovery and get another chance to tune in after failures.
  await q.route('**/radio/*.mp3',route=>route.abort('failed'));
  await q.tap('#tune');
  await q.tap('#tune');
  await waitForState(q,'idle');
  await q.tap('#tune');
  await waitForState(q,'error',23000);
  assert((await q.locator('#notice').innerText()).includes('Retry'));
  await q.unroute('**/radio/*.mp3');
  await q.tap('#tune');
  await waitForSound(q);
  await q.tap('#tune');
  assert.deepEqual(problems,[]);
  console.log('OK interrupted stream, cancellation, retry, recovery');
} finally { await browser.close(); }
