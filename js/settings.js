import { emit } from "./events.js";

/** Every setting with its default; the default's type is the setting's type. */
export const DEFAULTS = Object.freeze({
	/** Seconds between photos. */
	interval: 1,
	/** Beats per interval, the last of which takes the photo. */
	beats: 3,
	/** Seconds of countdown before the first photo, and after resuming. */
	leadIn: 3,
	/** Play a tone on every beat. */
	sound: true,
	/** Tone volume, 0 to 1. */
	volume: 0.5,
	/** Show the beat box over the viewfinder. */
	visual: true,
	/** JPEG quality, 0.5 to 1. */
	quality: 0.92,
	/** Pages per exported zip, keeping each share small enough for the platform to handle. */
	batch: 100,
	/** `frame` grabs the video frame (fast, on the beat), `photo` asks the camera for a full resolution still. */
	capture: "frame",
	/** Camera torch, where the camera has one. */
	torch: false,
	/** Camera zoom, where the camera supports it; 0 leaves the camera default. */
	zoom: 0,
	/** The selected camera's device id, empty for the rear camera. */
	device: "",
});

const STORAGE_KEY = "book-scan:settings";

/** Clamp numeric settings into their valid range. */
const LIMITS = {
	interval: [0.2, 60],
	beats: [1, 8],
	leadIn: [0, 30],
	volume: [0, 1],
	quality: [0.5, 1],
	zoom: [0, 100],
	batch: [1, 1000],
};

/** Numeric settings rounded to whole numbers. */
const INTEGERS = new Set(["beats", "batch"]);

/**
 * The persisted settings: defaults, overlaid with localStorage, overlaid with
 * url params (ie `?interval=0.3&sound=0`). Url params apply to this visit only
 * until the setting is changed, which persists it.
 */
export class Settings {
	#stored;
	#overrides;

	constructor(search = location.search) {
		this.#stored = readStored();
		this.#overrides = {};
		for (const [key, raw] of new URLSearchParams(search)) {
			if (key in DEFAULTS) this.#overrides[key] = parse(key, raw);
		}
	}

	/** The current value of `key`. */
	get(key) {
		if (key in this.#overrides) return this.#overrides[key];
		if (key in this.#stored) return this.#stored[key];
		return DEFAULTS[key];
	}

	/** Every setting's current value. */
	all() {
		return Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, this.get(key)]));
	}

	/** Set and persist `key`, replacing any url override. */
	set(key, value) {
		value = sanitize(key, value);
		delete this.#overrides[key];
		this.#stored[key] = value;
		localStorage.setItem(STORAGE_KEY, JSON.stringify(this.#stored));
		emit("settings", { key, value });
	}
}

function readStored() {
	try {
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
		return Object.fromEntries(
			Object.entries(stored)
				.filter(([key]) => key in DEFAULTS)
				.map(([key, value]) => [key, sanitize(key, value)]),
		);
	} catch {
		return {};
	}
}

/** Parse a url param into the type of its default. */
function parse(key, raw) {
	switch (typeof DEFAULTS[key]) {
		case "boolean":
			return !["0", "false", "off", "no"].includes(raw.toLowerCase());
		case "number":
			return sanitize(key, Number(raw));
		default:
			return raw;
	}
}

/** Coerce `value` into the type and range of `key`, falling back to its default. */
function sanitize(key, value) {
	const fallback = DEFAULTS[key];
	switch (typeof fallback) {
		case "boolean":
			return Boolean(value);
		case "number": {
			const num = Number(value);
			if (!Number.isFinite(num)) return fallback;
			const [min, max] = LIMITS[key] ?? [-Infinity, Infinity];
			const clamped = Math.min(max, Math.max(min, num));
			return INTEGERS.has(key) ? Math.round(clamped) : clamped;
		}
		default:
			return String(value);
	}
}
