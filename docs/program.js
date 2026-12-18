import {createStation} from './schedule.js';

// Only this public shape crosses the boundary between the library and players.
// Construct each response from named fields, excluding all private draft data.
const hex = /^[0-9a-f]{32}$/;
function text(value, optional = false) {
  if ((value == null || value === '') && optional) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > 480 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Invalid track credit');
  }
  return value;
}

export function publicProgram(input) {
  if (input?.schema !== 1 || typeof input.revision !== 'string' || !hex.test(input.revision) || !Number.isSafeInteger(input.epoch) ||
      !Array.isArray(input.tracks) || input.tracks.length < 3 || input.tracks.length > 5000) {
    throw new Error('Invalid program');
  }
  const seen = new Set();
  const tracks = input.tracks.map(t => {
    if (typeof t.id !== 'string' || typeof t.md5 !== 'string' || !hex.test(t.id) || !hex.test(t.md5) || seen.has(t.id) ||
        !Number.isSafeInteger(t.ms) || t.ms < 1000 || t.ms > 14400000 ||
        !Number.isSafeInteger(t.bytes) || t.bytes <= 0 ||
        typeof t.wave !== 'string' || !/^[0-9a-z]{180}$/.test(t.wave)) {
      throw new Error('Invalid recording');
    }
    seen.add(t.id);
    const credit = text(t.credit, true);
    return {
      id:t.id, title:text(t.title), artist:text(t.artist), ...(credit ? {credit} : {}),
      ms:t.ms, wave:t.wave, bytes:t.bytes, md5:t.md5
    };
  });
  return {schema:1, revision:input.revision, epoch:input.epoch, tracks};
}

export function liveStation() {
  let schedule, revision;
  return {
    get revision() { return revision; },
    get count() { return schedule?.count ?? 0; },
    at: now => schedule.at(now),
    relative: (slot,n) => schedule.relative(slot,n),
    replace(input) {
      const program = publicProgram(input);
      if (program.revision === revision) return false;
      schedule = createStation(program.tracks, program.epoch);
      revision = program.revision;
      return true;
    }
  };
}
