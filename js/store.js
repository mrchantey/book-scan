import { crc32 } from "./crc32.js";
import { emit } from "./events.js";

const DB_NAME = "book-scan";
const STORE = "captures";
const THUMB_WIDTH = 240;

/**
 * The captured pages, persisted to IndexedDB as they arrive so a refresh or
 * crash mid book loses nothing. Each record is
 * `{ id, blob, crc, thumb, width, height, time }`, ordered by `id`, where
 * `crc` is the blob's crc32, computed at capture so exports never reread it.
 */
export class Store {
	#db;
	#count = 0;

	constructor(db, count) {
		this.#db = db;
		this.#count = count;
	}

	static async open() {
		// best effort storage may be evicted under disk pressure, losing a scan
		await navigator.storage?.persist?.().catch(() => false);
		const db = await request(
			Object.assign(indexedDB.open(DB_NAME, 1), {
				onupgradeneeded: (ev) => ev.target.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true }),
			}),
		);
		const count = await request(db.transaction(STORE).objectStore(STORE).count());
		return new Store(db, count);
	}

	/** The number of stored pages. */
	get count() {
		return this.#count;
	}

	/** Store a shot `{ blob, width, height, mode }`, emitting `captured`. */
	async add({ blob, width, height, mode }) {
		const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
		const record = { blob, crc, thumb: await thumbnail(blob), width, height, time: Date.now() };
		record.id = await request(this.#objects("readwrite").add(record));
		this.#count += 1;
		emit("captured", { id: record.id, index: this.#count, width, height, mime: blob.type, mode });
		return record;
	}

	/** Every stored page oldest first, or those with ids in `range`, an `IDBKeyRange`. */
	async list(range) {
		return request(this.#objects().getAll(range));
	}

	/** The page `id`, or undefined. */
	async get(id) {
		return request(this.#objects().get(id));
	}

	/** Delete the newest page, emitting `removed`; resolves to its id, or null when empty. */
	async removeLast() {
		const cursor = await request(this.#objects().openKeyCursor(null, "prev"));
		if (!cursor) return null;
		const id = cursor.primaryKey;
		await request(this.#objects("readwrite").delete(id));
		this.#count -= 1;
		emit("removed", { id });
		return id;
	}

	async clear() {
		await request(this.#objects("readwrite").clear());
		this.#count = 0;
		emit("cleared");
	}

	#objects(mode = "readonly") {
		return this.#db.transaction(STORE, mode).objectStore(STORE);
	}
}

/** Resolve an `IDBRequest`. */
function request(req) {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

/** A small JPEG of `blob` for the gallery, so hundreds of pages never decode at full size. */
async function thumbnail(blob) {
	const bitmap = await createImageBitmap(blob, { resizeWidth: THUMB_WIDTH, resizeQuality: "medium" });
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	canvas.getContext("2d").drawImage(bitmap, 0, 0);
	bitmap.close();
	return canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 });
}
