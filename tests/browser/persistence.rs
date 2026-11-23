use beet::prelude::*;
use book_scan::*;

/// The current value of the settings form control `name`.
async fn setting_input(scan: &BookScan, name: &str) -> String {
	scan.eval_string(&format!(
		"String(document.getElementById('settings-form').elements[{name:?}].value)"
	))
	.await
	.unwrap()
}

/// A setting changed in the form survives a reload; a url override shows in
/// the form but is never persisted.
#[beet::test(timeout_ms = 60_000)]
async fn settings_survive_reload() {
	let mut scan = BookScan::visit(FAST).await.unwrap();
	scan.click("#open-settings").await.unwrap();
	let beats = scan.find("input[name=beats]").await;
	beats.focus().await.unwrap();
	// number inputs have no selection to type over
	scan.evaluate("document.activeElement.value = ''")
		.await
		.unwrap();
	beats.type_text("4").await.unwrap();
	scan.click_text("Done").await.unwrap();
	scan.await_events("settings", 1).await.unwrap();

	scan.reload().await.unwrap();
	setting_input(&scan, "beats").await.xpect_eq("4");
	setting_input(&scan, "interval").await.xpect_eq("0.3");
	scan.eval_string("localStorage.getItem('book-scan:settings')")
		.await
		.unwrap()
		.xpect_eq(r#"{"beats":4}"#);
	scan.kill().await.unwrap();
}

/// Pages persist across a reload, and clearing (two taps) empties the store.
#[beet::test(timeout_ms = 60_000)]
async fn pages_survive_reload_until_cleared() {
	let mut scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(3).await.unwrap();
	scan.click("#stop").await.unwrap();
	let pages = scan.count().await.unwrap();

	scan.reload().await.unwrap();
	scan.count().await.unwrap().xpect_eq(pages);
	scan.find_all("#thumbs li").await.len().xpect_eq(pages);

	scan.click("#open-gallery").await.unwrap();
	scan.click("#clear").await.unwrap();
	// the first tap only arms the button
	scan.count().await.unwrap().xpect_eq(pages);
	scan.find("#clear")
		.await
		.xpect_text("Tap again to clear")
		.await;
	scan.click("#clear").await.unwrap();
	scan.await_events("cleared", 1).await.unwrap();
	scan.count().await.unwrap().xpect_eq(0);
	scan.find_all("#thumbs li").await.len().xpect_eq(0);

	scan.reload().await.unwrap();
	scan.count().await.unwrap().xpect_eq(0);
	scan.kill().await.unwrap();
}
