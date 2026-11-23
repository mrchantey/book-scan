import { emit, on } from "./events.js";

/** Tone shapes: a high beep for prep beats, a low boop for the photo, a soft tick for the lead-in. */
const TONES = {
	beep: { frequency: 880, duration: 0.08 },
	boop: { frequency: 440, duration: 0.16 },
	tick: { frequency: 660, duration: 0.05 },
};

/**
 * Plays a tone on every beat and lead-in second. The `AudioContext` is created
 * on the first `state` change, which is dispatched synchronously from the start
 * tap, so mobile autoplay rules see a user gesture.
 */
export class Sound {
	#settings;
	#context = null;

	constructor(settings) {
		this.#settings = settings;
		on("state", ({ state }) => {
			if (state === "lead-in" || state === "running") this.#unlock();
		});
		on("leadin", () => this.#play("tick"));
		on("beat", ({ capture }) => this.#play(capture ? "boop" : "beep"));
	}

	#unlock() {
		this.#context ??= new AudioContext();
		if (this.#context.state === "suspended") this.#context.resume();
	}

	#play(kind) {
		if (!this.#settings.get("sound") || !this.#context) return;
		const { frequency, duration } = TONES[kind];
		const cx = this.#context;
		const start = cx.currentTime;
		const osc = cx.createOscillator();
		const gain = cx.createGain();
		osc.frequency.value = frequency;
		// a short attack and release, so the tone never clicks
		gain.gain.setValueAtTime(0, start);
		gain.gain.linearRampToValueAtTime(this.#settings.get("volume"), start + 0.005);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
		osc.connect(gain).connect(cx.destination);
		osc.start(start);
		osc.stop(start + duration + 0.01);
		emit("tone", { kind });
	}
}
