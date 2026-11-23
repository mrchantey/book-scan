use beet::prelude::*;
use book_scan::*;
use std::io::Read;

/// The zip the app builds from its stored pages, plus each page's own bytes.
async fn zip_and_pages(scan: &BookScan) -> (Vec<u8>, Vec<Vec<u8>>) {
	let value = scan
        .evaluate_value(
            r#"(async () => {
			const { Store } = await import("/js/store.js");
			const { zip, pageFiles } = await import("/js/export.js");
			const records = await (await Store.open()).list();
			const bytes = async blob => Array.from(new Uint8Array(await blob.arrayBuffer()));
			return {
				zip: await bytes(await zip(pageFiles(records))),
				pages: await Promise.all(records.map(record => bytes(record.blob))),
			};
		})()"#,
        )
        .await
        .unwrap();
	(
		serde_json::from_value(value["zip"].clone()).unwrap(),
		serde_json::from_value(value["pages"].clone()).unwrap(),
	)
}

/// The export is a valid zip of `page-0001.jpg` onward, byte identical to the
/// stored pages.
#[beet::test(timeout_ms = 60_000)]
async fn zips_pages() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(3).await.unwrap();
	scan.click("#stop").await.unwrap();
	let (zip, pages) = zip_and_pages(&scan).await;

	let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip)).unwrap();
	archive.len().xpect_eq(pages.len());
	for (i, page) in pages.iter().enumerate() {
		let mut entry = archive.by_index(i).unwrap();
		entry
			.name()
			.xpect_eq(format!("page-{:04}.jpg", i + 1).as_str());
		let mut bytes = Vec::new();
		// reading verifies each entry's crc32
		entry.read_to_end(&mut bytes).unwrap();
		bytes.xpect_eq(page.clone());
	}
	scan.kill().await.unwrap();
}

/// The gallery's export button hands the zip to the platform.
#[beet::test(timeout_ms = 60_000)]
async fn export_button_exports() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(2).await.unwrap();
	scan.click("#stop").await.unwrap();
	scan.click("#open-gallery").await.unwrap();
	scan.click("#export").await.unwrap();
	let exported = scan.await_events("exported", 1).await.unwrap();
	exported[0]["name"]
		.as_str()
		.unwrap()
		.xpect_starts_with("book-scan-")
		.xpect_ends_with(".zip");
	exported[0]["size"].as_u64().unwrap().xpect_greater_than(0);
	scan.kill().await.unwrap();
}
