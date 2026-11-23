use beet::prelude::*;
use book_scan::*;

/// Each cycle is `beats - 1` prep beats then the photo beat, cycle after cycle.
#[beet::test(timeout_ms = 60_000)]
async fn beats_in_order() {
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(2).await.unwrap();
	let beats = scan.await_events("beat", 6).await.unwrap();
	let summary = beats[..6]
		.iter()
		.map(|beat| {
			(
				beat["beat"].as_u64().unwrap(),
				beat["cycle"].as_u64().unwrap(),
				beat["capture"].as_bool().unwrap(),
			)
		})
		.collect::<Vec<_>>();
	summary.xpect_eq(vec![
		(1, 0, false),
		(2, 0, false),
		(3, 0, true),
		(1, 1, false),
		(2, 1, false),
		(3, 1, true),
	]);
	scan.kill().await.unwrap();
}

/// A single beat per page photographs on every beat.
#[beet::test(timeout_ms = 60_000)]
async fn single_beat_captures_every_beat() {
	let scan = BookScan::visit(&format!("{FAST}&beats=1")).await.unwrap();
	scan.scan(3).await.unwrap();
	scan.events("beat")
		.await
		.unwrap()
		.iter()
		.all(|beat| beat["capture"].as_bool() == Some(true))
		.xpect_true();
	scan.kill().await.unwrap();
}

/// Photo beats land one interval apart: they target the previous beat's due
/// time, so timer jitter never accumulates.
#[beet::test(timeout_ms = 60_000)]
async fn captures_on_the_interval() {
	const INTERVAL_MS: f64 = 300.;
	let scan = BookScan::visit(FAST).await.unwrap();
	scan.scan(5).await.unwrap();
	let times = scan
		.events("beat")
		.await
		.unwrap()
		.into_iter()
		.filter(|beat| beat["capture"].as_bool() == Some(true))
		.map(|beat| beat["time"].as_f64().unwrap())
		.collect::<Vec<_>>();
	for pair in times.windows(2) {
		let gap = pair[1] - pair[0];
		(gap - INTERVAL_MS).abs().xpect_less_than(60.);
	}
	// drift: the fifth photo lands four intervals after the first
	(times[4] - times[0] - 4. * INTERVAL_MS)
		.abs()
		.xpect_less_than(60.);
	scan.kill().await.unwrap();
}

/// The lead-in counts down whole seconds, then the first cycle begins.
#[beet::test(timeout_ms = 60_000)]
async fn leads_in() {
	let scan = BookScan::visit("interval=0.3&leadIn=2").await.unwrap();
	scan.click("#start").await.unwrap();
	scan.state().await.unwrap().xpect_eq("lead-in");
	scan.await_events("captured", 1).await.unwrap();
	let leadin = scan.events("leadin").await.unwrap();
	leadin
		.iter()
		.map(|ev| ev["remaining"].as_u64().unwrap())
		.collect::<Vec<_>>()
		.xpect_eq(vec![2, 1]);
	let first_beat = scan.events("beat").await.unwrap()[0]["time"]
		.as_f64()
		.unwrap();
	let start = leadin[0]["time"].as_f64().unwrap();
	(first_beat - start - 2000.).abs().xpect_less_than(100.);
	scan.kill().await.unwrap();
}
