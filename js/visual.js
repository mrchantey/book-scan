import { on } from "./events.js";

/**
 * The beat box over the viewfinder: the beat number on each prep beat, a solid
 * green flash on the photo beat, and the remaining seconds during the lead-in.
 */
export class Visual {
	#settings;
	#box;

	constructor(box, settings) {
		this.#box = box;
		this.#settings = settings;
		on("leadin", ({ remaining }) => this.#show("lead", remaining));
		on("beat", ({ beat, capture }) => this.#show(capture ? "capture" : "prep", beat));
		on("state", ({ state }) => {
			if (state === "idle" || state === "paused") this.#hide();
		});
		on("settings", ({ key, value }) => {
			if (key === "visual" && !value) this.#hide();
		});
	}

	#show(kind, label) {
		if (!this.#settings.get("visual")) return;
		const box = this.#box;
		box.hidden = false;
		box.textContent = label;
		box.dataset.kind = kind;
		// restart the flash animation, even when the kind repeats
		box.classList.remove("flash");
		void box.offsetWidth;
		box.classList.add("flash");
	}

	#hide() {
		this.#box.hidden = true;
		delete this.#box.dataset.kind;
	}
}
