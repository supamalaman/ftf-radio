// All callers use the same instant, album length and seed. A page refresh never
// draws another order, and seeking to a distant date needs no previous state.
export const EPOCH = Date.UTC(2026, 11, 18);
const SEED = 0x46544631;
const mod = (n, m) => ((n % m) + m) % m;

export function randomFor(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(input, seed) {
  const result = input.slice();
  const draw = randomFor(seed);
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(draw() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function createStation(tracks, epoch = EPOCH, seed = SEED) {
  const count = tracks.length;
  if (count < 3 || new Set(tracks.map(t => t.id)).size !== count ||
      tracks.some(t => !t.id || !Number.isSafeInteger(t.ms) || t.ms <= 0)) {
    throw new Error('A station needs at least three distinct tracks with positive durations.');
  }
  const length = tracks.reduce((sum, track) => sum + track.ms, 0);
  const cache = new Map();
  const buffer = Math.min(10, Math.floor(count / 3));

  // Give everyone a turn opening the set. Two adjacent bags of openers
  // cannot put the same song on both edges. This only changes slot zero.
  function opening(cycle) {
    const bag = Math.floor(cycle / count);
    const deal = i => shuffle(tracks, seed ^ 0xa1316c05 ^ Math.imul(i, 0x9e3779b9));
    const order = deal(bag);
    if (order[0] === deal(bag - 1)[count - 1]) [order[0], order[1]] = [order[1], order[0]];
    return order[mod(cycle, count)];
  }

  function raw(cycle) {
    const first = opening(cycle);
    const rest = shuffle(tracks.filter(t => t !== first), seed ^ Math.imul(cycle, 0x85ebca6b));
    return [first, ...rest];
  }

  function rotation(cycle) {
    if (cache.has(cycle)) return cache.get(cycle);
    const order = raw(cycle);
    // Keep the last ten songs clear of the next ten. Swaps touch only the
    // middle and tail, so inspecting one future head is always sufficient.
    const upcoming = new Set(raw(cycle + 1).slice(0, buffer));
    let substitute = count - buffer - 1;
    for (let i = count - buffer; i < count; i++) {
      if (!upcoming.has(order[i])) continue;
      while (upcoming.has(order[substitute])) substitute--;
      [order[i], order[substitute]] = [order[substitute], order[i]];
      substitute--;
    }
    let time = epoch + cycle * length;
    const slots = order.map((track, index) => {
      const start = time;
      time += track.ms;
      return Object.freeze({track, index, cycle, start, end: time});
    });
    if (cache.size >= 5) cache.delete(cache.keys().next().value);
    cache.set(cycle, Object.freeze(slots));
    return slots;
  }

  function at(now) {
    const cycle = Math.floor((now - epoch) / length);
    const slots = rotation(cycle);
    let left = 0, right = count - 1;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (now < slots[mid].end) right = mid;
      else left = mid + 1;
    }
    return slots[left];
  }

  function relative(slot, distance) {
    const i = slot.index + distance;
    return rotation(slot.cycle + Math.floor(i / count))[mod(i, count)];
  }

  return {at, relative, rotation, length, count};
}
