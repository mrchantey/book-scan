import { on } from "./events.js";
import { exportPages } from "./export.js";

/** How long the clear button waits for its confirming second tap. */
const CONFIRM_MS = 3000;

/**
 * Binds the page: controls, keyboard shortcuts, the settings form, the status
 * line, the page counter and the gallery. Mirrors app state onto `<body>` as
 * `data-state` and `data-camera` for styling.
 */
export class Ui {
	#settings;
	#camera;
	#store;
	#scheduler;
	#el;
	/** Gallery thumbnails by record id: `{ item, url }`. */
	#thumbs = new Map();
	/** The last page id of each exported batch, by batch index, so a batch that changed shows as not exported. */
	#exported = new Map();
	/** The batch index being exported, or null. */
	#exporting = null;

	constructor({ settings, camera, store, scheduler }) {
		this.#settings = settings;
		this.#camera = camera;
		this.#store = store;
		this.#scheduler = scheduler;
		this.#el = Object.fromEntries(
			[
				"start",
				"stop",
				"undo",
				"count",
				"status",
				"settings",
				"settings-form",
				"open-settings",
				"gallery",
				"open-gallery",
				"thumbs",
				"exports",
				"clear",
				"viewer",
				"viewer-image",
				"retry",
			].map((id) => [id, document.getElementById(id)]),
		);
		this.#bindControls();
		this.#bindKeys();
		this.#bindSettings();
		this.#bindEvents();
	}

	/** Fill the gallery with the pages already stored. */
	async load() {
		for (const record of await this.#store.list()) this.#addThumb(record);
		this.#renderCount();
	}

	#bindControls() {
		const el = this.#el;
		el.start.addEventListener("click", () => this.#scheduler.toggle());
		el.stop.addEventListener("click", () => this.#scheduler.stop());
		el.undo.addEventListener("click", () => this.#store.removeLast());
		el.retry.addEventListener("click", () => this.#camera.start(this.#settings.get("device")));
		el["open-settings"].addEventListener("click", () => el.settings.showModal());
		el["open-gallery"].addEventListener("click", () => el.gallery.showModal());
		el.exports.addEventListener("click", (ev) => {
			const button = ev.target.closest("[data-batch]");
			if (button) this.#export(Number(button.dataset.batch));
		});
		el.clear.addEventListener("click", () => this.#clear());
		el.thumbs.addEventListener("click", (ev) => {
			const item = ev.target.closest("[data-id]");
			if (item) this.#view(Number(item.dataset.id));
		});
		el.viewer.addEventListener("click", () => el.viewer.close());
		el.viewer.addEventListener("close", () => URL.revokeObjectURL(el["viewer-image"].src));
		// a tap on the backdrop closes any dialog; the dialog's own padding is
		// also its event target, so test the point rather than the target
		for (const dialog of document.querySelectorAll("dialog")) {
			dialog.addEventListener("click", (ev) => {
				const rect = dialog.getBoundingClientRect();
				const inside = ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
				if (ev.target === dialog && !inside) dialog.close();
			});
		}
	}

	/** Space or enter toggles, backspace undoes, escape stops; ignored while typing or in a dialog. */
	#bindKeys() {
		const ignored = (ev) => ev.target.closest("input, select, textarea") || document.querySelector("dialog[open]");
		// a focused button activates on space keyup: the shortcut already acted on keydown
		document.addEventListener("keyup", (ev) => {
			if (ev.key === " " && !ignored(ev)) ev.preventDefault();
		});
		document.addEventListener("keydown", (ev) => {
			if (ignored(ev)) return;
			const action = {
				" ": () => this.#scheduler.toggle(),
				Enter: () => this.#scheduler.toggle(),
				Backspace: () => this.#store.removeLast(),
				Escape: () => this.#scheduler.stop(),
			}[ev.key];
			if (!action) return;
			ev.preventDefault();
			action();
		});
	}

	/** Each form control's `name` is a setting key, its value type the setting's type. */
	#bindSettings() {
		const form = this.#el["settings-form"];
		for (const [key, value] of Object.entries(this.#settings.all())) {
			const input = form.elements[key];
			if (!input) continue;
			if (input.type === "checkbox") input.checked = value;
			else input.value = value;
		}
		form.addEventListener("change", (ev) => {
			const input = ev.target;
			if (!input.name) return;
			const value = input.type === "checkbox" ? input.checked : input.type === "range" || input.type === "number" ? Number(input.value) : input.value;
			this.#settings.set(input.name, value);
		});
	}

	#bindEvents() {
		const el = this.#el;
		on("state", ({ state }) => {
			document.body.dataset.state = state;
			el.start.textContent = { idle: "Start", paused: "Resume" }[state] ?? "Pause";
			el.stop.disabled = state === "idle";
		});
		on("camera", (camera) => this.#onCamera(camera));
		on("captured", async ({ id }) => {
			const record = await this.#store.get(id);
			if (record) this.#addThumb(record);
			this.#renderCount();
		});
		on("removed", ({ id }) => {
			this.#removeThumb(id);
			this.#renderCount();
		});
		on("cleared", () => {
			for (const id of [...this.#thumbs.keys()]) this.#removeThumb(id);
			this.#exported.clear();
			this.#renderCount();
		});
		on("settings", ({ key }) => {
			if (key !== "batch") return;
			this.#exported.clear();
			this.#renderExports();
		});
		on("skipped", ({ reason }) => this.#setStatus(`Skipped a page: ${reason}.`));
	}

	async #onCamera({ status, message, torch, zoom }) {
		document.body.dataset.camera = status;
		this.#setStatus(message);
		this.#el.retry.hidden = status === "ready";
		this.#el.start.disabled = status !== "ready";
		if (status !== "ready") {
			this.#scheduler.stop();
			return;
		}
		const form = this.#el["settings-form"];
		form.querySelector("[data-cap=torch]").hidden = !torch;
		form.querySelector("[data-cap=zoom]").hidden = !zoom;
		if (zoom) Object.assign(form.elements.zoom, { min: zoom.min, max: zoom.max, step: zoom.step || 0.1 });
		this.#renderDevices(await this.#camera.devices());
	}

	#renderDevices(devices) {
		const select = this.#el["settings-form"].elements.device;
		const current = this.#settings.get("device");
		select.replaceChildren(
			new Option("Rear camera", ""),
			...devices.map((device) => new Option(device.label, device.id, false, device.id === current)),
		);
		select.closest("label").hidden = devices.length < 2;
	}

	#renderCount() {
		this.#el.count.textContent = this.#store.count;
		this.#el.undo.disabled = this.#store.count === 0;
		this.#renderExports();
	}

	/** One export button per batch, ie `Export 1–100`, marked done once exported. */
	#renderExports() {
		const size = this.#settings.get("batch");
		this.#el.exports.replaceChildren(
			...this.#batches().map((ids, index) => {
				const first = index * size + 1;
				const last = first + ids.length - 1;
				const button = Object.assign(document.createElement("button"), {
					className: "primary",
					textContent: first === last ? `Export ${first}` : `Export ${first}–${last}`,
					disabled: this.#exporting === index,
				});
				button.dataset.batch = index;
				if (this.#exported.get(index) === ids.at(-1)) button.dataset.done = "";
				return button;
			}),
		);
	}

	/** The stored page ids in capture order, chunked into `batch` sized exports. */
	#batches() {
		const ids = [...this.#thumbs.keys()];
		const size = this.#settings.get("batch");
		return Array.from({ length: Math.ceil(ids.length / size) }, (_, index) => ids.slice(index * size, (index + 1) * size));
	}

	#setStatus(message) {
		this.#el.status.textContent = message;
	}

	#addThumb(record) {
		const url = URL.createObjectURL(record.thumb);
		const item = document.createElement("li");
		item.dataset.id = record.id;
		const img = Object.assign(document.createElement("img"), { src: url, alt: "", loading: "lazy" });
		// reserve the thumbnail's space, so the gallery never shifts as images load
		img.style.aspectRatio = `${record.width} / ${record.height}`;
		item.append(img);
		this.#el.thumbs.append(item);
		this.#thumbs.set(record.id, { item, url });
	}

	#removeThumb(id) {
		const thumb = this.#thumbs.get(id);
		if (!thumb) return;
		thumb.item.remove();
		URL.revokeObjectURL(thumb.url);
		this.#thumbs.delete(id);
	}

	async #view(id) {
		const record = await this.#store.get(id);
		if (!record) return;
		this.#el["viewer-image"].src = URL.createObjectURL(record.blob);
		this.#el.viewer.showModal();
	}

	/** Export batch `index`, each its own share so no single file grows too large to share. */
	async #export(index) {
		const ids = this.#batches()[index];
		if (!ids) return;
		this.#exporting = index;
		this.#renderExports();
		try {
			const records = await this.#store.list(IDBKeyRange.bound(ids[0], ids.at(-1)));
			if (await exportPages(records, index * this.#settings.get("batch") + 1)) this.#exported.set(index, ids.at(-1));
		} catch (err) {
			this.#setStatus(`Export failed: ${err.message}`);
		} finally {
			this.#exporting = null;
			this.#renderExports();
		}
	}

	/** The first tap arms the button, a second within `CONFIRM_MS` clears every page. */
	async #clear() {
		const button = this.#el.clear;
		if (!button.dataset.armed) {
			button.dataset.armed = "true";
			button.textContent = "Tap again to clear";
			setTimeout(() => this.#disarmClear(), CONFIRM_MS);
			return;
		}
		this.#disarmClear();
		await this.#store.clear();
	}

	#disarmClear() {
		delete this.#el.clear.dataset.armed;
		this.#el.clear.textContent = "Clear all";
	}
}
