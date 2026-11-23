# Book Scan

Turn a phone on a tripod into a book scanner. Book Scan photographs the rear camera on a steady rhythm while you turn pages: a beep, beep, boop and a green beat box tell you when the photo lands, so you can settle into turning a page right after every boop. Pages are saved on the phone as they are taken and exported as zips of numbered JPEGs, 100 pages per zip.

It is a single static page (`index.html` plus ES modules in `js/`) with no build step and no dependencies, served over https by a [beet](https://github.com/mrchantey/beet) entry (`main.bsx`).

## Quick start

1. Serve it from this directory: `just serve`. This builds beet-cli from a [beet](https://github.com/mrchantey/beet) checkout at `../worktrees/beet/misc/beet` (the `beet` path in the `justfile`), and the first run takes a while.
2. On the phone, on the same network, open `https://<this machine's LAN ip>:8337`. The certificate is self-signed, so accept the one-time warning: the camera only works in a secure context. Beet caches the certificate in `~/.config/beet/cache/tls`, so the exception survives restarts.
3. Allow camera access, mount the phone above the book, and tap **Start**.
4. After the lead-in countdown, turn the page right after each boop (the green flash).
5. Tap **Pages**, then each **Export** button, ie **Export 1–100**, to share or download that batch. A tick marks each batch once exported, and the pages are numbered across the whole book, so every zip unzips into one folder.

Plain `http://127.0.0.1:8337` also works on the machine running the server.

## Scanning tips

- Mount the phone square over the book, ie on a tripod with a horizontal arm, and frame a two page spread or a single page per photo.
- Even, diffuse light beats the torch: the torch's glare washes out glossy pages.
- Start slow (2 seconds per page) and shorten the interval once the rhythm feels natural.
- A missed page turn is fixed with **Undo** (or backspace), which deletes the newest photo.
- The screen stays awake while scanning. Switching away from the app pauses it, since a hidden page loses its camera.

## Settings

Settings persist on the device. Any of them can also be set for one visit with url params, ie `?interval=2&sound=0`, which is handy for bookmarking a setup.

| Setting | Param | Default | Description |
| --- | --- | --- | --- |
| Seconds per page | `interval` | `1` | Time between photos, from 0.2 to 60 |
| Beats per page | `beats` | `3` | Beats in each interval, the last takes the photo |
| Lead-in seconds | `leadIn` | `3` | Countdown before the first photo, and after resuming |
| Sound | `sound` | on | Beep on prep beats, boop on the photo beat, tick during the lead-in |
| Volume | `volume` | `0.5` | Tone volume, from 0 to 1 |
| Beat box | `visual` | on | Shows the beat number, flashing green on the photo beat |
| Capture | `capture` | `frame` | `frame` grabs the video frame exactly on the beat; `photo` asks the camera for a full resolution still, which has more pixels but can lag |
| JPEG quality | `quality` | `0.92` | From 0.5 to 1 |
| Pages per zip | `batch` | `100` | Pages in each exported zip, from 1 to 1000 |
| Camera | `device` | rear | Shown when there is more than one camera |
| Torch | `torch` | off | Shown when the camera has one |
| Zoom | `zoom` | camera default | Shown when the camera supports it |

## Keyboard

A keyboard or bluetooth page turner can drive a scan:

| Key | Action |
| --- | --- |
| Space, Enter | Start, pause or resume |
| Backspace | Undo the newest page |
| Escape | Stop |

## How it works

A scheduler owns time and emits `bookscan:*` events on `document` (listed in `js/events.js`); the camera, sound, beat box, storage and ui each listen and act. Each interval is split into beats that target the previous beat's due time rather than when the timer fired, so the rhythm never drifts over a long book.

```mermaid
flowchart LR
	ui[ui.js] -->|start, pause, stop| sched[scheduler.js]
	sched -->|beat| sound[sound.js]
	sched -->|beat| visual[visual.js]
	sched -->|photo beat| cam[camera.js]
	cam -->|jpeg| store[store.js, IndexedDB]
	store -->|captured, removed| ui
	ui -->|export| exp[export.js, zip]
```

Pages go to IndexedDB the moment they are taken, so a refresh or a crash mid book loses nothing. Each page's crc32 is computed as it is stored, so export only stitches the stored JPEGs into an uncompressed zip (they are already compressed) without rereading them. Each batch of pages is its own zip, handed to the share sheet where the platform supports sharing files, otherwise downloaded: a 500 page 4K scan runs to 1 to 2 GB, more than a share sheet handles well in one file. Storage is requested as persistent, so the browser does not evict a scan under disk pressure, and a full disk pauses the scan rather than beeping over lost pages.

## Tests

The Rust crate in this directory is a browser test suite over beet's webdriver: it serves this directory through the same router `main.bsx` declares and drives headless chromium, whose camera is a generated video of solid coloured pages, so tests can check every photo is a real frame. Needs `chromedriver` and `chromium` on `PATH`.

```sh
just test
```

Tests observe only the app's events and DOM, see `src/lib.rs` for the harness. The crate depends on beet by path and shares the beet worktree's `target` dir (`.cargo/config.toml`) to reuse its build.

## Limitations

- Built for Android Chrome. iOS Safari lacks `ImageCapture`, so `photo` mode falls back to video frames there.
- `frame` mode is limited to the video stream's resolution, often 1080p or 4K depending on the phone.
- A zip is capped at 4 GB (no zip64), far above a 100 page batch.
- No install or offline launch: chrome refuses service workers on an origin whose certificate it does not trust, which the self-signed dev cert is.
- The headless test camera has no torch or zoom, cannot hold a wake lock and has no share sheet or speakers, so those are checked by hand on a phone: torch and zoom controls appear and apply, the screen stays on through a long scan, export opens the share sheet, and the tones are audible.
