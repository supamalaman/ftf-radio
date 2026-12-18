# FTF Radio

[Listen to For The Free Radio](https://supamalaman.github.io/ftf-radio/)

A 24-hour station from Honolulu. Press **Tune in** to join the live track. **Stop** disconnects. The next time you tune in, you return to the shared broadcast. Use the knob, arrow keys or device volume controls. Press M to mute. The log shows upcoming and recent songs in Honolulu time.

![FTF Radio at sunset](docs/assets/on-air.jpg)

## How it runs

* GitHub Pages serves the player from the main branch’s [docs](docs) directory. It has no build step or always-on computer.
* The [Cloudflare Worker](worker/index.js) provides a UTC clock at `/clock` and streams public listening copies from a private R2 bucket. It reads the active rotation from a single R2 object and exposes the [public fields](docs/program.js) at `/program`. It checks the exact key, length and ETag against the active rotation and handles single byte ranges for joining mid-track. There is no upload, directory or private playback route.
* The [broadcast schedule](docs/schedule.js) uses a UTC origin and the sum of the catalog’s durations. Each listener independently computes the same track and offset, even after the device wakes up. The original 125-track rotation lasted 5 hours, 12 minutes and 25.241 seconds. Every round deals a different opener and a seeded Fisher–Yates shuffle. The final ten songs stay out of the next ten on rotations with 30 or more songs. Smaller sets reserve a third. The cassette insert changes with the recording and rotation.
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

Set FTF_CHROME to use an existing Chromium executable. The browser checks load the current program. Unit tests use synthetic recordings and a simulated bucket so test edits stay local.

## Publishing changes

The private station editor prepares a draft and previews audio locally. Changes to the rotation need no GitHub release. Only someone with the station’s Cloudflare write credentials can publish.

1. Prepare approved radio copies with embedded metadata and artwork removed. Keep masters, local file paths, credentials and working playlists outside Git. A public listener can save anything played by the station.
2. Upload and verify new copies under immutable `radio/<id>.mp3` keys. The ID is the first 32 hexadecimal characters of the SHA-256 digest. Each track has display credits, decoded duration in milliseconds, 180 base-36 waveform bins, byte length and a single-part MD5 ETag.
3. Review the enabled songs and check the live revision. Publish one validated `station/v1.json` object with schema 1, a fresh revision, a shared UTC epoch in milliseconds and an ordered array of at least three tracks. Retain the same epoch for credit changes. Check the public response after publishing.
4. The player checks for updates every minute while visible or playing, and on return from the background. A temporary program fetch failure leaves an existing schedule in place. Previously downloaded audio may remain on listener devices. The Worker rejects new requests for disabled tracks.

Keep old objects private for rollback. Restore a previous program through the editor and review the change before publishing again. Keep the AUDIO binding in [wrangler.jsonc](wrangler.jsonc) pointed at the private bucket. Do not enable direct public bucket access.

The station artwork and recordings belong to their respective creators. Font licenses are included with the locally served [font files](docs/assets/fonts).
