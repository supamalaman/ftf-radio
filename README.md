# FTF Radio

[Listen to For The Free Radio](https://supamalaman.github.io/ftf-radio/)

A 24-hour station from Honolulu. Press **Tune in** to join the live track. **Stop** disconnects. The next time you tune in, you return to the shared broadcast. Use the knob, arrow keys or device volume controls. Press M to mute. The log shows upcoming and recent songs in Honolulu time.

![FTF Radio at sunset](docs/assets/on-air.jpg)

## How it runs

* GitHub Pages serves the player from the main branch’s [docs](docs) directory. It has no build step or always-on computer.
* The [Cloudflare Worker](worker/index.js) provides a UTC clock at `/clock` and streams public listening copies from a private R2 bucket. It checks the exact key, length and ETag against [the release list](worker/files.json) and handles single byte ranges for joining mid-track. There is no upload, directory or private playback route.
* The [broadcast schedule](docs/schedule.js) uses a UTC origin and the sum of the catalog’s durations. Each listener independently computes the same track and offset, even after the device wakes up. The 125-track rotation lasts 5 hours, 12 minutes and 25.241 seconds. Every round deals a different opener and a seeded Fisher–Yates shuffle. The final ten songs stay out of the next ten. The cassette insert changes with the recording and rotation.
* The [receiver](docs/receiver.js) starts only after a listener gesture. It uses one media element, preloads one upcoming track near each handoff when possible, and rejoins the correct point after a connection interruption. The browser stores the volume preference locally. Device audio policies can interrupt background playback. Press Tune in again to resume live.

## Development

Use Node.js 22.12 or later, npm and Python 3. The player only needs a static web server and access to the station endpoints.

```sh
npm ci
npm test
npm run worker:check
npm run preview
```

Open [the local player](http://127.0.0.1:8096/). The smoke checks use fresh browser profiles, the real media endpoint, phone and desktop layouts, a simulated change of rotation, and a failed connection.

```sh
npx playwright-core install chromium webkit
npm run browser
ENGINE=webkit npm run browser
SITE=https://supamalaman.github.io/ftf-radio/ npm run browser
```

Set FTF_CHROME to use an existing Chromium executable. The tests include the release count and duration. Update those checks when changing the program.

## Releasing a new set

1. Prepare only approved radio copies, with embedded metadata and artwork removed. Keep masters, source names, credentials and working playlists outside Git. A public listener can save anything played by the station.
2. Store each MP3 under `radio/<id>.mp3`, where the id is the first 32 hexadecimal characters of the SHA-256 digest. Use immutable keys. The catalog stores display credits, the decoded duration in milliseconds and 180 base-36 amplitude values per track.
3. Update the server release list with the byte length and R2 ETag. Keep the previous approved keys available during a changeover. Verify the Worker binding in [wrangler.jsonc](wrangler.jsonc), run the checks and deploy the Worker with an authorized Cloudflare account. Check full and partial reads from the public endpoint.
4. Publish the matching player through GitHub Pages. Changing the catalog length or order changes the timeline. Coordinate the epoch and version for any new release. For a rollback, restore the matching player and Worker versions together.

The station artwork and recordings belong to their respective creators. Font licenses are included with the locally served [font files](docs/assets/fonts).
