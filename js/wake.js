import { on } from "./events.js";

/**
 * Keeps the screen awake while scanning: holds a wake lock in `lead-in` and
 * `running`, reacquiring it when the page becomes visible again (the browser
 * drops it on hide). Silently does nothing where the api is missing.
 */
export class Wake {
	#lock = null;
	#wanted = false;

	constructor() {
		on("state", ({ state }) => {
			this.#wanted = state === "lead-in" || state === "running";
			this.#sync();
		});
		document.addEventListener("visibilitychange", () => this.#sync());
	}

	async #sync() {
		if (!("wakeLock" in navigator)) return;
		if (this.#wanted && !this.#lock && document.visibilityState === "visible") {
			try {
				this.#lock = await navigator.wakeLock.request("screen");
				this.#lock.addEventListener("release", () => (this.#lock = null));
			} catch (err) {
				console.warn("wake lock unavailable:", err.message);
			}
		} else if (!this.#wanted && this.#lock) {
			await this.#lock.release();
			this.#lock = null;
		}
	}
}
