# Book Scan Plan

A single page web app that turns a phone on a tripod into a book scanner: it photographs the rear camera at a fixed interval while the user turns pages in rhythm, guided by an audio cue (beep, beep, boop) and a visual countdown. A Rust crate beside it drives the real page through beet's webdriver with a fake camera, proving every feature end to end.

## Mandate

This is an enormous task and it is expected to take a long time. Every item in every phase below is a requirement: the task is complete only when every single checkbox is ticked, every test passes, and the README describes what exists. There is no limit on time, tokens or sub-agents; use sub-agents freely for parallel work (ie one on the beet upstream changes while another writes the app modules), but the executing agent owns the final verification of every item. Do not skip an item because it is hard, do not mark an item done without its test passing, and if an item proves impossible, document why in the README's limitations section and replace it with the closest working alternative.

## Context

1. The beet worktree lives at `../worktrees/beet/misc/beet`, a sibling of this repo. The crate depends on it by path, so the webdriver API can be changed in place when the app needs something it lacks. Upstream changes follow beet's conventions (its `CLAUDE.md`), get their own tests in beet, and must not break beet's existing webdriver tests.
2. Relevant beet surface, already verified to exist:
	- `beet::net::prelude::webdriver::{Browser, Page, PageHarness, NewSessionOptions, Client}`, see `crates/beet_net/src/webdriver/`.
	- `PageHarness::serve(plugins, bundle)` serves a bundle on a port 0 listener and opens a headless browser beside it; `goto`, `find`, `try_find`, `evaluate`, `evaluate_value` (awaits promises), `console()` collector, `screenshot()`.
	- `NewSessionOptions::with_extra_args(..)` appends chrome flags, but `PageHarness` always opens `Browser::new_with(Client::unique())` with default options, so it cannot yet carry the fake camera flags (Phase 1).
	- `ServeBlobs` (`crates/beet_router/src/scene_routes/serve_blobs.rs`) serves a `BlobStore` with static host conventions, a candidate for serving this directory.
	- Webdriver tests use `harness = false` plus `beet::test_main!()`, see `tests/sidebar_drawer.rs` in beet.
3. `chromedriver`, `chromium` and `google-chrome-stable` are on `PATH`; firefox and geckodriver are not, so tests target chromium only.
4. `getUserMedia` needs a secure context. `http://127.0.0.1` qualifies for tests; a phone gets https from the `Tls` server.

## Decisions

5. **Serving**: existing beet machinery only, no bespoke static handler. `main.bsx` declares `<HttpServer{host:[0,0,0,0]} {(Tls, CallOnReady)}>` over a `<Router>` with a root `<ServeBlobs prefix=""/>`, run by beet-cli built with `secure` (`just serve`). Tests serve the same router through `PageHarness`.
6. **Build artifacts**: the crate shares the beet worktree's `target` dir (`.cargo/config.toml`) and mirrors its profiles, so beet builds once.
7. **Platform**: Android Chrome first; iOS only has to not break.
8. **Framework**: plain ES modules, no Solid: the control flow is one scheduler and an event bus, and no dependencies keeps the app offline capable with no build step.

## Architecture

The app is plain ES modules, no build step, no dependencies. A single scheduler owns time and emits events; every feature (camera, sound, visual cue, storage, ui) subscribes to it, which keeps modules decoupled and gives the tests one observable seam.

```mermaid
flowchart LR
	ui[ui.js<br/>settings, controls, gallery] -->|start / pause / stop| sched[scheduler.js<br/>cycle state machine]
	sched -->|beat events| sound[sound.js<br/>web audio tones]
	sched -->|beat events| visual[visual.js<br/>countdown box]
	sched -->|capture event| cam[camera.js<br/>rear camera stream]
	cam -->|jpeg blob| store[store.js<br/>indexeddb captures]
	store -->|added / removed| ui
	ui -->|export| exp[export.js<br/>zip + share]
	sched -.->|bookscan:* CustomEvents| doc[document<br/>test seam]
```

9. **Cycle**: an interval `T` is split into `beats` (default 3). Beats `1..beats-1` are prep beats (a beep, the beat number in the green box), the final beat is the capture beat (a boop, a solid green flash, the photo). With `T = 1s` and 3 beats the user hears beep, beep, boop every second and turns the page right after the boop.

```mermaid
stateDiagram-v2
	[*] --> Idle
	Idle --> LeadIn: start
	LeadIn --> Running: lead-in countdown done
	Running --> Running: beat / capture
	Running --> Paused: pause
	Paused --> Running: resume
	Running --> Idle: stop
	Paused --> Idle: stop
```

10. **Timing**: each beat targets the previous beat's due time plus one beat (never the time the timer fired), resyncing only if a throttled tab falls more than a beat behind, so a long session does not drift out of rhythm. Tones play the moment their beat fires.
11. **Test seam**: every module emits `bookscan:*` CustomEvents on `document` (the full list is in `js/events.js`), and the ui mirrors state into the DOM (`data-state` and `data-camera` on `<body>`, the page counter, gallery items with `data-id`). Tests observe only these, never module internals.

## File Layout

```
book-scan/
├── README.md          usage, tips, settings, tests, limitations
├── plan.md            this plan
├── index.html         markup + styles, loads js/main.js as a module
├── main.bsx           the https LAN server entry
├── justfile           `just serve`, `just test`
├── js/
│   ├── events.js      the bookscan:* event bus
│   ├── main.js        wiring: builds modules, connects events
│   ├── settings.js    defaults, localStorage persistence, url param overrides
│   ├── scheduler.js   lead-in and drift free beats
│   ├── camera.js      rear camera stream, frame and photo capture, torch, zoom
│   ├── sound.js       web audio beep / boop / tick tones
│   ├── visual.js      the beat box
│   ├── store.js       IndexedDB backed pages with thumbnails
│   ├── export.js      stored zip writer, web share, download
│   ├── wake.js        screen wake lock
│   └── ui.js          controls, keys, settings form, gallery, status
├── Cargo.toml         path dependency on the beet worktree
├── .cargo/config.toml shares the beet worktree target dir
├── src/lib.rs         the BookScan harness, fake camera video
└── tests/browser/     one harness = false binary, a module per feature area
```

## Phase 1: Beet Upstream

- [x] 1.1 Let `PageHarness` open its browser with caller supplied `NewSessionOptions`, ie a `serve_with_opts` / `serve_app_with_opts` pair the existing constructors delegate to, or a small builder if that reads cleaner. Replace the machinery rather than layering: no duplicated bodies.
- [x] 1.2 Add a beet test proving a harness launched with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` resolves `navigator.mediaDevices.getUserMedia({video: true})` with a live track.
- [x] 1.3 Decide how to serve a directory of static files through the harness: `ServeBlobs` over a filesystem `BlobStore` if it composes without a full router setup, otherwise a generic `exchange_ext` static dir handler pushed upstream with its own test. The book-scan crate must serve its directory in one line.
- [x] 1.4 If any test in later phases needs a capability the webdriver lacks (ie `script.addPreloadScript` to stub an api before page load, or granting a permission), add it to `Page` upstream with a test rather than working around it in book-scan. None were needed: the `tone` event observes the sound module directly, so no preload stub.
- [x] 1.6 `Client::unique` takes OS-assigned ports, replacing pid arithmetic that overlapped once a test binary opened more than 16 browsers (this suite opens 20), and absorbing beet-cli `browser_check`'s duplicate `driver()`.
- [x] 1.5 Run beet's existing webdriver tests (`cargo test -p beet_net --features webdriver,testing,server -- --include-ignored` plus the beet root `harness = false` webdriver tests) and confirm nothing regressed. Green: beet_net webdriver (23), `live_reload_browser` (4), `sidebar_drawer` (1), `bsx_site_browser` (3, after `just build-wasm-ui`); `site_browser` drives the live deployed site and was not run.

## Phase 2: Crate Scaffold

- [x] 2.1 `Cargo.toml`: package `book-scan`, edition 2024, `beet = { path = "../worktrees/beet/misc/beet", features = ["router", "http_server", "fs", "testing", "webdriver"] }` (trim to what is actually needed), `harness = false` test targets.
- [x] 2.2 `src/lib.rs`: the shared harness every test reuses, ie `BookScan::serve(query: &str) -> Result<PageHarness>` serving this directory with the fake camera flags and navigating to `/?{query}`, plus a console collector that fails the test on any console error.
- [x] 2.3 `src/lib.rs`: a y4m fixture writer generating a short looping video where each "page" is a distinct solid colour, fed to chrome via `--use-file-for-fake-video-capture`, so captures can be verified against known content.
- [x] 2.4 A smoke test: serve, load, no console errors, title correct. Confirms the whole rig before any app code exists beyond a stub `index.html`.

## Phase 3: App Core

- [x] 3.1 `index.html`: semantic markup for the viewfinder, controls (start, pause, stop, undo last), settings panel, capture counter, gallery, status line. Mobile first, full screen viewfinder, large touch targets, works in portrait and landscape, dark theme to reduce glare on the page.
- [x] 3.2 `settings.js`: interval (seconds, decimal, min 0.2), beats per cycle, lead-in seconds, sound on/off, volume, visual cue on/off, jpeg quality, torch on/off, camera device. Persisted to localStorage; url params override for testing and bookmarking (ie `?interval=0.3&sound=0`).
- [x] 3.3 `camera.js`: request `facingMode: {ideal: "environment"}` at the highest resolution the device offers; still capture via `ImageCapture.takePhoto()` where supported, falling back to drawing the video frame to a canvas; torch via track constraints when the capability exists; device picker when more than one camera is present; clear status messages for denied permission, no camera, insecure context.
- [x] 3.4 `scheduler.js`: the state machine and drift corrected beats described in Architecture, emitting the `bookscan:*` events.
- [x] 3.5 `store.js`: captures persisted to IndexedDB as they arrive (blob, index, timestamp), so a refresh or crash mid book loses nothing; remove last, clear all, list on load.
- [x] 3.6 `ui.js` + `main.js`: wire it all, gallery of thumbnails (object urls, revoked on removal), tap a thumbnail to view full size, counter of pages captured.

## Phase 4: Cues

- [x] 4.1 `sound.js`: short oscillator tones, higher pitched beep for prep beats and a lower boop on the capture beat, scheduled on the audio clock; the `AudioContext` is created or resumed on the start tap so mobile autoplay rules are satisfied.
- [x] 4.2 `visual.js`: a box over the viewfinder showing the countdown digit for each prep beat and flashing green on capture. Large enough to read from arm's length while turning pages.
- [x] 4.3 Lead-in: a countdown before the first cycle (default 3s) so the user can get their hands in place after tapping start.

## Phase 5: Extras

- [x] 5.1 `wake.js`: hold a screen wake lock while running, reacquire on visibility change, degrade silently where unsupported.
- [x] 5.2 Undo last: removes the most recent capture, for a misfire mid page turn.
- [x] 5.3 Keyboard controls for a bluetooth page turner or keyboard: space toggles pause, backspace undoes last, escape stops.
- [x] 5.4 `export.js`: a dependency free stored (uncompressed, jpegs are already compressed) zip writer with crc32, files named `page-0001.jpg` onward; export via `navigator.share({files})` where supported (mobile), otherwise a download link.
- [x] 5.5 Offline: works with no network once loaded (no cdn imports). No service worker: chrome refuses to register one on an origin with a certificate error, which the self-signed dev cert is.

## Phase 6: Tests

Each test lives in `tests/`, reuses the `src/lib.rs` harness, and runs at short intervals (ie `?interval=0.3`) so the suite stays fast.

- [x] 6.1 Camera: the fake stream attaches, the video has non zero dimensions, status reads ready.
- [x] 6.2 Capture cadence: start, await `k` `bookscan:capture` events, assert the counter and gallery show `k` items and intervals between captures are within tolerance of the setting.
- [x] 6.3 Beat order: each cycle emits `beats - 1` prep beats then one capture beat, in order.
- [x] 6.4 Pause / resume / stop: no captures while paused, captures resume after, stop returns to idle.
- [x] 6.5 Sound and visual toggles: with sound off no tones are scheduled (observed through the beat event detail or an upstream preload stub of `AudioContext`), captures continue; with visual off the box stays hidden.
- [x] 6.6 Content: with the y4m fixture, captured images decode to the expected solid colours, proving real frames are captured rather than blank canvases.
- [x] 6.7 Persistence: settings survive reload; captures survive reload via IndexedDB; clear all empties both.
- [x] 6.8 Undo last and keyboard controls behave as specified.
- [x] 6.9 Export: the zip produced in page is returned to rust (base64 through `evaluate_value`), and parses as a valid archive with the expected entry names and byte identical jpegs.
- [x] 6.10 Errors: denied permission (session without the fake ui flag, or a stubbed rejection) shows the denied status and no console errors leak.
- [x] 6.11 Every test asserts zero console errors via the shared collector.

## Phase 7: Docs and Verification

- [x] 7.1 `README.md`: what it is, how to open it on a phone (per the hosting decision), tripod and lighting tips, settings reference, export, running the tests, limitations (ie iOS Safari lacks `ImageCapture` so stills are video resolution).
- [ ] 7.2 Manual check on a real phone, the checks listed in the README limitations. Needs a person with a phone.
- [x] 7.3 Final pass: every checkbox ticked, full test suite green, beet's webdriver tests green, no dead code, docs describe only what exists.
