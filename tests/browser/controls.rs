use beet::exports::bevy::input::keyboard::Key;
use beet::prelude::*;
use book_scan::*;

/// How long to watch for photos that should not happen.
const QUIET: Duration = Duration::from_millis(1000);

/// No photos while paused, photos again after resuming, idle after stopping.
#[beet::test(timeout_ms = 60_000)]
async fn pauses_resumes_and_stops() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(2).await.unwrap();

	scan.click("#start").await.unwrap();
	scan.state().await.unwrap().xpect_eq("paused");
	scan.find("#start").await.xpect_text("Resume").await;
	let paused_at = scan.events("captured").await.unwrap().len();
	time_ext::sleep(QUIET).await;
	scan.events("captured")
		.await
		.unwrap()
		.len()
		.xpect_eq(paused_at);

	scan.click("#start").await.unwrap();
	scan.state().await.unwrap().xpect_eq("running");
	scan.await_events("captured", paused_at + 2).await.unwrap();

	scan.click("#stop").await.unwrap();
	scan.state().await.unwrap().xpect_eq("idle");
	scan.find("#start").await.xpect_text("Start").await;
	scan.flag("#cue", "hidden").await.unwrap().xpect_true();
	scan.kill().await.unwrap();
}

/// Undo drops the newest page from the store, the counter and the gallery.
#[beet::test(timeout_ms = 60_000)]
async fn undoes_last_page() {
	let scan = BookScan::visit(FAST).await.unwrap();
	let captured = scan.scan(3).await.unwrap();
	scan.click("#stop").await.unwrap();
	let pages = scan.count().await.unwrap();
	scan.click("#undo").await.unwrap();
	let removed = scan.await_events("removed", 1).await.unwrap();
	removed[0]["id"].xpect_eq(captured.last().unwrap()["id"].clone());
	scan.count().await.unwrap().xpect_eq(pages - 1);
	scan.find_all("#thumbs li").await.len().xpect_eq(pages - 1);
	scan.kill().await.unwrap();
}

/// Space toggles, backspace undoes and escape stops, even with a control
/// button focused (which must not also activate the button).
#[beet::test(timeout_ms = 60_000)]
async fn keyboard_controls() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.press(Key::Space).await.unwrap();
	scan.await_events("captured", 2).await.unwrap();

	// the start button now has focus: one press is still one toggle
	scan.click("#start").await.unwrap();
	scan.state().await.unwrap().xpect_eq("paused");
	scan.press(Key::Space).await.unwrap();
	scan.state().await.unwrap().xpect_eq("running");
	scan.press(Key::Space).await.unwrap();
	scan.state().await.unwrap().xpect_eq("paused");

	let pages = scan.count().await.unwrap();
	scan.press(Key::Backspace).await.unwrap();
	scan.await_events("removed", 1).await.unwrap();
	scan.count().await.unwrap().xpect_eq(pages - 1);

	scan.press(Key::Escape).await.unwrap();
	scan.state().await.unwrap().xpect_eq("idle");
	scan.kill().await.unwrap();
}
