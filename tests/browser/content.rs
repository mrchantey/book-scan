use beet::prelude::*;
use book_scan::*;

/// Every stored page is a full size JPEG of a real frame of the fake camera's
/// video, taken in `mode`, and the scan spans several of its pages.
async fn captures_real_pages(mode: &str) {
	let scan = BookScan::visit(&format!("{FAST}&capture={mode}"))
		.await
		.unwrap();
	let captured = scan.scan(6).await.unwrap();
	scan.click("#stop").await.unwrap();
	for page in &captured {
		page["mode"].as_str().unwrap().xpect_eq(mode);
		page["mime"].as_str().unwrap().xpect_eq("image/jpeg");
		page["width"].as_u64().unwrap().xpect_eq(320);
		page["height"].as_u64().unwrap().xpect_eq(240);
	}
	let pages = scan
		.stored_colors()
		.await
		.unwrap()
		.into_iter()
		.map(|color| {
			page_of(color)
				.ok_or_else(|| format!("{color:?} is not a page colour"))
				.unwrap()
		})
		.collect::<std::collections::BTreeSet<_>>();
	pages.len().xpect_greater_than(1);
	scan.kill().await.unwrap();
}

#[beet::test(timeout_ms = 60_000)]
async fn frames_are_real_pages() { captures_real_pages("frame").await; }

/// The fake camera's `takePhoto` answers png, so this also covers the jpeg
/// re-encode.
#[beet::test(timeout_ms = 60_000)]
async fn photos_are_real_pages() { captures_real_pages("photo").await; }
