use beet::prelude::*;
use book_scan::*;

/// The tone `kind` of every recorded `tone` event.
async fn tones(scan: &BookScan) -> Vec<String> {
	scan.events("tone")
		.await
		.unwrap()
		.into_iter()
		.map(|tone| tone["kind"].as_str().unwrap().to_string())
		.collect()
}

/// Beep, beep, boop: a tone per prep beat and a lower one on the photo beat.
#[beet::test(timeout_ms = 60_000)]
async fn beeps_then_boops() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(2).await.unwrap();
	scan.click("#stop").await.unwrap();
	tones(&scan).await[..6].to_vec().xpect_eq(
		["beep", "beep", "boop", "beep", "beep", "boop"]
			.map(String::from)
			.to_vec(),
	);
	scan.kill().await.unwrap();
}

/// The lead-in ticks once per second.
#[beet::test(timeout_ms = 60_000)]
async fn lead_in_ticks() {
	let scan = BookScan::visit("interval=0.3&leadIn=2").await.unwrap();
	scan.scan(1).await.unwrap();
	tones(&scan).await[..2]
		.to_vec()
		.xpect_eq(vec!["tick".to_string(), "tick".to_string()]);
	scan.kill().await.unwrap();
}

/// With sound off the rhythm and photos carry on in silence.
#[beet::test(timeout_ms = 60_000)]
async fn silent_when_sound_off() {
	let scan = BookScan::visit(&format!("{FAST}&sound=0")).await.unwrap();
	scan.scan(2).await.unwrap();
	tones(&scan).await.xpect_empty();
	scan.kill().await.unwrap();
}

/// The beat box shows each beat number, flashing green on the photo beat.
#[beet::test(timeout_ms = 60_000)]
async fn beat_box_counts() {
	let scan = BookScan::visit("interval=3&leadIn=0").await.unwrap();
	scan.click("#start").await.unwrap();
	let cue = scan.find("#cue").await;
	cue.xpect_text("1").await;
	cue.xpect_attr("data-kind", "prep").await;
	cue.xpect_text("2").await;
	cue.xpect_text("3").await;
	cue.xpect_attr("data-kind", "capture").await;
	scan.kill().await.unwrap();
}

/// With the beat box off it never shows.
#[beet::test(timeout_ms = 60_000)]
async fn no_beat_box_when_visual_off() {
	let scan = BookScan::visit(&format!("{FAST}&visual=0")).await.unwrap();
	scan.scan(2).await.unwrap();
	scan.flag("#cue", "hidden").await.unwrap().xpect_true();
	scan.kill().await.unwrap();
}
