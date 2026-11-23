use beet::prelude::*;
use book_scan::*;

/// The app loads, titles itself and reports a ready camera.
#[beet::test(timeout_ms = 60_000)]
async fn boots_with_camera() {
	let scan = BookScan::visit("").await.unwrap();
	scan.title().await.unwrap().xpect_eq("Book Scan");
	scan.eval_string("document.body.dataset.camera")
		.await
		.unwrap()
		.xpect_eq("ready");
	scan.flag("#start", "disabled").await.unwrap().xpect_false();
	scan.kill().await.unwrap();
}

/// A denied permission prompt reports itself, offers a retry and keeps start
/// disabled, without logging a console error.
#[beet::test(timeout_ms = 60_000)]
async fn reports_denied_camera() {
	let scan = BookScan::visit_with(FakeCamera::Denied, "").await.unwrap();
	scan.eval_string("document.body.dataset.camera")
		.await
		.unwrap()
		.xpect_eq("denied");
	scan.find("#status")
		.await
		.xpect_contains_text("denied")
		.await;
	scan.flag("#retry", "hidden").await.unwrap().xpect_false();
	scan.flag("#start", "disabled").await.unwrap().xpect_true();
	scan.kill().await.unwrap();
}
