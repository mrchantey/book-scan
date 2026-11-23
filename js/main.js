import { Camera } from "./camera.js";
import { emit, on } from "./events.js";
import { Scheduler } from "./scheduler.js";
import { Settings } from "./settings.js";
import { Sound } from "./sound.js";
import { Store } from "./store.js";
import { Ui } from "./ui.js";
import { Visual } from "./visual.js";
import { Wake } from "./wake.js";

const settings = new Settings();
const camera = new Camera(document.getElementById("video"));
const store = await Store.open();
const scheduler = new Scheduler(settings);
new Sound(settings);
new Visual(document.getElementById("cue"), settings);
new Wake();
const ui = new Ui({ settings, camera, store, scheduler });

// photograph every capture beat, skipping one that lands mid capture
let capturing = false;
on("beat", async ({ capture }) => {
	if (!capture) return;
	if (capturing) return emit("skipped", { reason: "the camera was still busy" });
	capturing = true;
	try {
		await store.add(await camera.capture({ mode: settings.get("capture"), quality: settings.get("quality") }));
	} catch (err) {
		console.error("capture failed:", err);
		// a full disk fails every later beat too, so stop rather than beep over lost pages
		if (err.name === "QuotaExceededError") scheduler.pause();
		emit("skipped", { reason: err.name === "QuotaExceededError" ? "storage is full, export and clear to continue" : err.message });
	} finally {
		capturing = false;
	}
});

// apply camera settings as they change
on("settings", ({ key, value }) => {
	if (key === "device") camera.start(value);
	else if (key === "torch") camera.setTorch(value);
	else if (key === "zoom") camera.setZoom(value);
});
on("camera", ({ status }) => {
	if (status !== "ready") return;
	camera.setTorch(settings.get("torch"));
	camera.setZoom(settings.get("zoom"));
});

// a hidden page loses its camera on mobile, so pause rather than shoot blanks
document.addEventListener("visibilitychange", () => {
	if (document.hidden) scheduler.pause();
});

await ui.load();
emit("state", { state: scheduler.state });
await camera.start(settings.get("device"));
document.body.dataset.ready = "true";
