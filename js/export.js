import { crc32 } from "./crc32.js";
import { emit } from "./events.js";

/** The zip `version needed` field and the general purpose flag marking utf-8 names. */
const VERSION = 20;
const UTF8_FLAG = 0x0800;
/** Without zip64, sizes and offsets are 32 bit. */
const MAX_ZIP_BYTES = 0xffffffff;

/**
 * Export `records` as `book-scan-<date>-<first>-<last>.zip`, where `first`
 * is the 1 based page number of `records[0]`. Shared where the platform can
 * share files, otherwise downloaded. Resolves false if the share was dismissed.
 */
export async function exportPages(records, first = 1) {
	const last = first + records.length - 1;
	const name = `book-scan-${new Date().toISOString().slice(0, 10)}-${pad(first)}-${pad(last)}.zip`;
	const file = new File([await zip(pageFiles(records, first))], name, { type: "application/zip" });
	let method = "download";
	if (navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], title: name });
			method = "share";
		} catch (err) {
			// a dismissed share sheet is the user's choice, anything else falls back
			if (err.name === "AbortError") return false;
			download(file);
		}
	} else {
		download(file);
	}
	emit("exported", { name, size: file.size, method, first, last });
	return true;
}

/**
 * Name each page `page-0001.jpg` onward in capture order, numbering from
 * `first` so every batch unzips into one folder without clashes.
 */
export function pageFiles(records, first = 1) {
	return records.map((record, i) => ({ name: `page-${pad(first + i)}.jpg`, blob: record.blob, crc: record.crc }));
}

/** A page number padded to four digits. */
function pad(page) {
	return String(page).padStart(4, "0");
}

/**
 * A stored (uncompressed) zip of `files` `{ name, blob, crc? }`: the pages are
 * already compressed images, so deflating them would only cost time. A `crc`
 * computed at capture skips reading the blob, the slow part of a large export.
 */
export async function zip(files) {
	const encoder = new TextEncoder();
	const { time, date } = dosDateTime(new Date());
	const parts = [];
	const central = [];
	let offset = 0;
	for (const { name, blob, crc: known } of files) {
		const nameBytes = encoder.encode(name);
		const crc = known ?? crc32(new Uint8Array(await blob.arrayBuffer()));
		const fields = { crc, size: blob.size, time, date, nameBytes };
		parts.push(localHeader(fields), blob);
		central.push(centralHeader({ ...fields, offset }));
		offset += 30 + nameBytes.length + blob.size;
	}
	const centralSize = central.reduce((sum, header) => sum + header.length, 0);
	if (offset + centralSize > MAX_ZIP_BYTES) throw new Error("too many pages for one zip, export in batches");
	parts.push(...central, endOfCentral(files.length, centralSize, offset));
	return new Blob(parts, { type: "application/zip" });
}

function localHeader({ crc, size, time, date, nameBytes }) {
	const header = new DataView(new ArrayBuffer(30 + nameBytes.length));
	header.setUint32(0, 0x04034b50, true);
	header.setUint16(4, VERSION, true);
	header.setUint16(6, UTF8_FLAG, true);
	header.setUint16(8, 0, true); // stored
	header.setUint16(10, time, true);
	header.setUint16(12, date, true);
	header.setUint32(14, crc, true);
	header.setUint32(18, size, true);
	header.setUint32(22, size, true);
	header.setUint16(26, nameBytes.length, true);
	header.setUint16(28, 0, true);
	new Uint8Array(header.buffer).set(nameBytes, 30);
	return new Uint8Array(header.buffer);
}

function centralHeader({ crc, size, time, date, nameBytes, offset }) {
	const header = new DataView(new ArrayBuffer(46 + nameBytes.length));
	header.setUint32(0, 0x02014b50, true);
	header.setUint16(4, VERSION, true);
	header.setUint16(6, VERSION, true);
	header.setUint16(8, UTF8_FLAG, true);
	header.setUint16(10, 0, true);
	header.setUint16(12, time, true);
	header.setUint16(14, date, true);
	header.setUint32(16, crc, true);
	header.setUint32(20, size, true);
	header.setUint32(24, size, true);
	header.setUint16(28, nameBytes.length, true);
	// extra, comment, disk, internal and external attributes stay zero
	header.setUint32(42, offset, true);
	new Uint8Array(header.buffer).set(nameBytes, 46);
	return new Uint8Array(header.buffer);
}

function endOfCentral(count, size, offset) {
	const record = new DataView(new ArrayBuffer(22));
	record.setUint32(0, 0x06054b50, true);
	record.setUint16(8, count, true);
	record.setUint16(10, count, true);
	record.setUint32(12, size, true);
	record.setUint32(16, offset, true);
	return new Uint8Array(record.buffer);
}

/** The local time packed into the two 16 bit MS-DOS fields zip uses. */
function dosDateTime(now) {
	return {
		time: (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1),
		date: ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
	};
}

function download(file) {
	const url = URL.createObjectURL(file);
	const anchor = Object.assign(document.createElement("a"), { href: url, download: file.name });
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
