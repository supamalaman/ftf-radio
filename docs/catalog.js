// For previously cached versions of the player, while they age out of caches.
const response = await fetch('https://ftf-radio.supamalaman.workers.dev/program',{cache:'no-store'});
export const {tracks} = await response.json();
