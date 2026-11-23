import { emit } from "./events.js";

/**
 * The camera stream behind the viewfinder: opens the rear camera at the highest
 * resolution it offers and takes stills from it, either by grabbing the current
 * video frame or by asking the camera for a full resolution photo.
 */
export class Camera {
	#video;
	#stream = null;
	#canvas = document.createElement("canvas");
	#warnedPhoto = false;

	constructor(video) {
		this.#video = video;
	}

	/** The live video track, if the camera is open. */
	get track() {
		return this.#stream?.getVideoTracks()[0] ?? null;
	}

	/** Open the camera `deviceId`, or the rear camera when empty, emitting a `camera` event either way. */
	async start(deviceId = "") {
		if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
			return report("insecure", "The camera needs https: open this page over https or on localhost.");
		}
		this.stop();
		const video = {
			width: { ideal: 4096 },
			height: { ideal: 4096 },
			...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } }),
		};
		try {
			this.#stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
		} catch (err) {
			return report(...describeError(err));
		}
		// the camera went away under us, ie another app took it or the phone slept
		this.track.addEventListener("ended", () => report("error", "The camera stopped: tap retry."));
		this.#video.srcObject = this.#stream;
		await this.#video.play().catch(() => {});
		// a frame must be decoded before its dimensions are known
		if (!this.#video.videoWidth) {
			await new Promise((resolve) => this.#video.addEventListener("loadedmetadata", resolve, { once: true }));
		}
		const caps = this.track.getCapabilities?.() ?? {};
		const width = this.#video.videoWidth;
		const height = this.#video.videoHeight;
		report("ready", `Camera ready, ${width}×${height}`, {
			width,
			height,
			torch: Boolean(caps.torch),
			zoom: caps.zoom ? { min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step } : null,
		});
	}

	stop() {
		this.#stream?.getTracks().forEach((track) => track.stop());
		this.#stream = null;
	}

	/** The available cameras, labelled once permission is granted. */
	async devices() {
		const devices = (await navigator.mediaDevices?.enumerateDevices()) ?? [];
		return devices
			.filter((device) => device.kind === "videoinput")
			.map((device, i) => ({ id: device.deviceId, label: device.label || `Camera ${i + 1}` }));
	}

	async setTorch(on) {
		await this.#constrain("torch", on);
	}

	/** Apply `zoom`, where 0 leaves the camera default. */
	async setZoom(zoom) {
		if (zoom > 0) await this.#constrain("zoom", zoom);
	}

	/**
	 * Take a JPEG still `{ blob, width, height, mode }`: `photo` mode asks the
	 * camera for a full resolution photo where `ImageCapture` exists, falling back
	 * to `frame`, the current video frame. `mode` is the one that actually ran.
	 */
	async capture({ mode = "frame", quality = 0.92 } = {}) {
		if (!this.track) throw new Error("the camera is not open");
		if (mode === "photo" && "ImageCapture" in window) {
			try {
				const photo = await new ImageCapture(this.track).takePhoto();
				const bitmap = await createImageBitmap(photo);
				// some cameras hand back png, many times the size of the jpeg
				const blob = photo.type === "image/jpeg" ? photo : await this.#encode(bitmap, quality);
				const shot = { blob, width: bitmap.width, height: bitmap.height, mode: "photo" };
				bitmap.close();
				return shot;
			} catch (err) {
				if (!this.#warnedPhoto) console.warn("photo capture failed, grabbing frames instead:", err.message);
				this.#warnedPhoto = true;
			}
		}
		const video = this.#video;
		const blob = await this.#encode(video, quality, video.videoWidth, video.videoHeight);
		return { blob, width: video.videoWidth, height: video.videoHeight, mode: "frame" };
	}

	/** Draw `image` and encode it as a JPEG at `quality`. */
	async #encode(image, quality, width = image.width, height = image.height) {
		const canvas = this.#canvas;
		canvas.width = width;
		canvas.height = height;
		canvas.getContext("2d").drawImage(image, 0, 0);
		return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
	}

	async #constrain(key, value) {
		const caps = this.track?.getCapabilities?.() ?? {};
		if (!(key in caps)) return;
		try {
			await this.track.applyConstraints({ advanced: [{ [key]: value }] });
		} catch (err) {
			console.warn(`could not set ${key}:`, err.message);
		}
	}
}

function report(status, message, extra = {}) {
	emit("camera", { status, message, width: 0, height: 0, torch: false, zoom: null, ...extra });
}

/** Map a `getUserMedia` rejection to a status and a message for the user. */
function describeError(err) {
	switch (err.name) {
		case "NotAllowedError":
		case "SecurityError":
			return ["denied", "Camera permission was denied: allow it in the browser's site settings, then retry."];
		case "NotFoundError":
		case "OverconstrainedError":
			return ["missing", "No camera was found."];
		case "NotReadableError":
			return ["error", "The camera is in use by another app."];
		default:
			return ["error", `The camera failed to start: ${err.message}`];
	}
}
