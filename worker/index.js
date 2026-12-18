import {publicProgram} from '../docs/program.js';

const programKey = 'station/v1.json';

async function loadProgram(bucket) {
  const file = await bucket.get(programKey);
  if (!file || file.size > 5000000) throw new Error('Missing or oversized program');
  return publicProgram(await file.json());
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, ETag',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff'
};

function empty(status, more = {}) {
  return new Response(null, {status, headers: {...cors, 'Cache-Control': 'no-store', ...more}});
}

// Browsers probe MP3s with single ordinary, open-ended, and suffix byte ranges.
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const offset = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (offset >= size || offset > last) return null;
  return {offset, length: last - offset + 1};
}

export default {
  async fetch(request, env) {
    const {method, headers} = request;
    const path = new URL(request.url).pathname;
    if (method === 'OPTIONS') {
      return empty(204, {
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, If-Range, If-None-Match',
        'Access-Control-Max-Age': '86400'
      });
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return empty(405, {Allow: 'GET, HEAD, OPTIONS'});
    }
    if (path === '/clock') {
      const h = {...cors, 'Cache-Control': 'no-store', 'Content-Type': 'application/json'};
      return new Response(method === 'HEAD' ? null : JSON.stringify({now: Date.now()}), {headers: h});
    }

    // Only the private operator can replace the program object. Neither
    // disabled recordings nor the R2 namespace are addressable by a listener.
    const file = /^\/radio\/([0-9a-f]{32}\.mp3)$/.exec(path)?.[1];
    if (!file && path !== '/program') return empty(404);
    let program;
    try {
      program = await loadProgram(env.AUDIO);
    } catch {
      console.error(JSON.stringify({event: 'program_unavailable'}));
      return empty(503, {'Retry-After': '5'});
    }
    if (path === '/program') {
      const etag = '"' + program.revision + '"';
      if (headers.get('If-None-Match') === etag) return empty(304, {ETag: etag});
      if (new URL(request.url).searchParams.get('known') === program.revision) return empty(204);
      const response = {...cors, ETag: etag, 'Cache-Control':'no-store', 'Content-Type':'application/json'};
      return new Response(method === 'HEAD' ? null : JSON.stringify(program), {headers:response});
    }
    const track = program.tracks.find(t => file === t.id + '.mp3');
    if (!track) return empty(404);
    const {bytes:size, md5:checksum} = track;
    const etag = '"' + checksum + '"';
    const media = {
      ...cors,
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-cache, no-transform',
      ETag: etag
    };
    const tags = headers.get('If-None-Match')?.split(',').map(tag => tag.trim().replace(/^W\//, ''));
    if (tags?.some(tag => tag === '*' || tag === etag)) return empty(304, media);

    let range;
    if (method === 'GET' && headers.has('Range') &&
        (!headers.has('If-Range') || headers.get('If-Range') === etag)) {
      range = parseRange(headers.get('Range'), size);
      if (!range) return empty(416, {'Content-Range': 'bytes */' + size, 'Accept-Ranges': 'bytes'});
      media['Content-Range'] = 'bytes ' + range.offset + '-' + (range.offset + range.length - 1) + '/' + size;
    }
    media['Content-Length'] = String(range?.length ?? size);
    try {
      const key = 'radio/' + file;
      const object = method === 'HEAD' ? await env.AUDIO.head(key) :
        await env.AUDIO.get(key, range ? {range} : {});
      if (!object) return empty(404);
      if (object.size !== size || object.etag !== checksum) {
        await object.body?.cancel();
        console.error(JSON.stringify({event: 'recording_mismatch', file}));
        return empty(503);
      }
      return new Response(method === 'HEAD' ? null : object.body, {
        status: range ? 206 : 200, headers: media
      });
    } catch {
      console.error(JSON.stringify({event: 'recording_unavailable', file}));
      return empty(503, {'Retry-After': '5'});
    }
  }
};
