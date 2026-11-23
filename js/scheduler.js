import { emit } from "./events.js";

/**
 * The capture rhythm: a lead-in countdown, then an endless run of cycles, each
 * `interval` seconds split into `beats` beats, the last of which takes the photo.
 *
 * Beats target the previous beat's target time plus one beat, never the time
 * the timer actually fired, so timer jitter never accumulates into drift.
 */
export class Scheduler {
	#settings;
	#state = "idle";
	#timer = null;
	/** The `performance.now()` the next beat is due. */
	#target = 0;
	/** Beats emitted since the run began. */
	#count = 0;

	constructor(settings) {
		this.#settings = settings;
	}

	/** One of `idle`, `lead-in`, `running` or `paused`. */
	get state() {
		return this.#state;
	}

	/** Start from idle, pause while active, resume while paused. */
	toggle() {
		if (this.#state === "idle" || this.#state === "paused") this.start();
		else this.pause();
	}

	/** Begin (or resume) through the lead-in countdown. */
	start() {
		if (this.#state === "running" || this.#state === "lead-in") return;
		this.#clear();
		const seconds = Math.ceil(this.#settings.get("leadIn"));
		if (seconds > 0) this.#leadIn(seconds);
		else this.#run();
	}

	pause() {
		if (this.#state !== "running" && this.#state !== "lead-in") return;
		this.#clear();
		this.#setState("paused");
	}

	stop() {
		if (this.#state === "idle") return;
		this.#clear();
		this.#setState("idle");
	}

	#leadIn(seconds) {
		this.#setState("lead-in");
		let remaining = seconds;
		this.#target = performance.now();
		const tick = () => {
			if (remaining === 0) return this.#run();
			emit("leadin", { remaining });
			remaining -= 1;
			this.#target += 1000;
			this.#schedule(tick);
		};
		tick();
	}

	#run() {
		this.#setState("running");
		this.#count = 0;
		this.#target = performance.now();
		this.#beat();
	}

	#beat = () => {
		const beats = this.#settings.get("beats");
		const index = this.#count % beats;
		emit("beat", {
			beat: index + 1,
			beats,
			cycle: Math.floor(this.#count / beats),
			capture: index === beats - 1,
		});
		this.#count += 1;
		this.#target += (this.#settings.get("interval") * 1000) / beats;
		// a throttled tab fell more than a beat behind: resync rather than burst
		if (this.#target < performance.now()) this.#target = performance.now();
		this.#schedule(this.#beat);
	};

	#schedule(func) {
		this.#timer = setTimeout(func, Math.max(0, this.#target - performance.now()));
	}

	#clear() {
		clearTimeout(this.#timer);
		this.#timer = null;
	}

	#setState(state) {
		this.#state = state;
		emit("state", { state });
	}
}
