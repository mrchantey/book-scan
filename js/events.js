/**
 * The app's one event bus: every module communicates through `bookscan:<type>`
 * CustomEvents on `document`, which is also the seam the browser tests observe.
 *
 * Event types and their detail:
 * - `state` `{ state }`: the scheduler entered `idle`, `lead-in`, `running` or `paused`
 * - `leadin` `{ remaining }`: whole seconds left before the first cycle
 * - `beat` `{ beat, beats, cycle, capture }`: one beat, `capture` on the last of each cycle
 * - `tone` `{ kind }`: a `beep`, `boop` or `tick` was played
 * - `captured` `{ id, index, width, height, mime, mode }`: a page was photographed and stored
 * - `skipped` `{ reason }`: a capture beat passed without a photo
 * - `removed` `{ id }`, `cleared` `{}`: captures were deleted
 * - `camera` `{ status, message, width, height, torch, zoom }`: the camera changed state
 * - `settings` `{ key, value }`: a setting changed
 * - `exported` `{ name, size, method }`: the captures were exported
 */
const PREFIX = "bookscan:";

/** Dispatch a `bookscan:<type>` event carrying `detail`. */
export function emit(type, detail = {}) {
	document.dispatchEvent(new CustomEvent(PREFIX + type, { detail }));
}

/** Listen for `bookscan:<type>`, calling `listener` with the event detail. */
export function on(type, listener) {
	document.addEventListener(PREFIX + type, (ev) => listener(ev.detail));
}
