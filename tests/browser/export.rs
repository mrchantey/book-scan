use beet::prelude::*;
use book_scan::*;
use std::io::Read;

/// The zip the app builds from its stored pages, plus each page's own bytes.
/// `files` is a js expression over `records` and the export module's
/// `pageFiles`, ie `pageFiles(records)`.
async fn zip_and_pages(
	scan: &BookScan,
	files: &str,
) -> (Vec<u8>, Vec<Vec<u8>>) {
	let value = scan
		.evaluate(&format!(
			r#"(async () => {{
			const {{ Store }} = await import("/js/store.js");
			const {{ zip, pageFiles }} = await import("/js/export.js");
			const records = await (await Store.open()).list();
			const files = {files};
			const bytes = async blob => Array.from(new Uint8Array(await blob.arrayBuffer()));
			return {{
				zip: await bytes(await zip(files)),
				pages: await Promise.all(files.map(file => bytes(file.blob))),
			}};
		}})()"#
		))
		.await
		.unwrap();
	(
		value["zip"].clone().into_serde().unwrap(),
		value["pages"].clone().into_serde().unwrap(),
	)
}

/// Assert `zip` holds `pages` byte for byte, named from `page-{first}.jpg`.
fn assert_zip(zip: Vec<u8>, pages: &[Vec<u8>], first: usize) {
	let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip)).unwrap();
	archive.len().xpect_eq(pages.len());
	for (i, page) in pages.iter().enumerate() {
		let mut entry = archive.by_index(i).unwrap();
		entry
			.name()
			.xpect_eq(format!("page-{:04}.jpg", first + i).as_str());
		let mut bytes = Vec::new();
		// reading verifies each entry's crc32
		entry.read_to_end(&mut bytes).unwrap();
		bytes.xpect_eq(page.clone());
	}
}

/// Scan with `query` appended to [`FAST`], then stop and undo down to exactly
/// `pages` pages, since a beat may land before the stop does.
async fn scanned(pages: usize, query: &str) -> BookScan {
	let scan = BookScan::visit(&format!("{FAST}{query}")).await.unwrap();
	scan.scan(pages).await.unwrap();
	scan.stop().await.unwrap();
	let extra = scan.count().await.unwrap() - pages;
	for undone in 1..=extra {
		scan.click("#undo").await.unwrap();
		scan.await_events("removed", undone).await.unwrap();
	}
	scan
}

/// The export is a valid zip of `page-0001.jpg` onward, byte identical to the
/// stored pages, using the crc32 stored at capture.
#[beet::test(timeout_ms = 60_000)]
async fn zips_pages() {
	let scan = scanned(3, "").await;
	let (zip, pages) = zip_and_pages(&scan, "pageFiles(records)").await;
	assert_zip(zip, &pages, 1);
	scan.kill().await.unwrap();
}

/// Files without a stored crc32 have it computed, and numbering starts at
/// the batch's first page.
#[beet::test(timeout_ms = 60_000)]
async fn zips_batch_without_crc() {
	let scan = scanned(3, "").await;
	let (zip, pages) = zip_and_pages(
		&scan,
		"pageFiles(records.slice(1), 2).map(({ crc, ...file }) => file)",
	)
	.await;
	assert_zip(zip, &pages, 2);
	scan.kill().await.unwrap();
}

/// The gallery shows one export per batch, each handed to the platform on its
/// own and marked done once exported.
#[beet::test(timeout_ms = 60_000)]
async fn exports_in_batches() {
	let scan = scanned(3, "&batch=2").await;
	scan.click("#open-gallery").await.unwrap();
	scan.eval_string(
		"[...document.querySelectorAll('#exports button')].map(button => button.textContent).join(', ')",
	)
	.await
	.unwrap()
	.xpect_eq("Export 1–2, Export 3");

	let last = r#"#exports [data-batch="1"]"#;
	scan.click(last).await.unwrap();
	let exported = scan.await_events("exported", 1).await.unwrap();
	exported[0]["name"]
		.as_str()
		.unwrap()
		.xpect_starts_with("book-scan-")
		.xpect_ends_with("-0003-0003.zip");
	exported[0]["size"].as_u64().unwrap().xpect_greater_than(0);
	scan.evaluate(&format!(
		"'done' in document.querySelector({last:?}).dataset"
	))
	.await
	.unwrap()
	.xpect_eq(Value::Bool(true));
	scan.kill().await.unwrap();
}
