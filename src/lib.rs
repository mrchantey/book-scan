//! Browser test harness for the book scan web app.
//!
//! [`BookScan`] serves this directory through the same router `main.bsx`
//! declares, opens it in a headless chromium whose camera is a [`FakeCamera`],
//! and records the app's `bookscan:*` events (see `js/events.js`) so tests
//! assert on what the app did rather than on its internals.

use beet::net::prelude::webdriver::*;
use beet::prelude::*;
use std::path::PathBuf;
use std::sync::OnceLock;

/// The fake camera's pages, in playback order: solid colours far enough apart
/// that a captured JPEG maps back to exactly one of them.
pub const PAGE_COLORS: [[u8; 3]; 4] =
	[[220, 40, 40], [40, 180, 60], [40, 80, 220], [230, 200, 40]];

/// A quick rhythm for tests: a photo every 0.3s, no lead-in.
pub const FAST: &str = "interval=0.3&leadIn=0";

/// Every event type the app emits, recorded from page load.
const EVENT_TYPES: &[&str] = &[
	"state", "leadin", "beat", "tone", "captured", "skipped", "removed",
	"cleared", "camera", "settings", "exported",
];

/// Whether no photo is under way and every one taken shows in the gallery.
const SETTLED: &str = "window.__bookscanInFlight === 0
	&& [...window.__bookscanPages].every(id =>
		document.querySelector(`#thumbs [data-id=\"${id}\"]`))";

/// How long an expected event may take to arrive.
const EVENT_TIMEOUT: Duration = Duration::from_secs(20);

/// The camera a [`BookScan`] browser sees.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum FakeCamera {
	/// A looping video of [`PAGE_COLORS`] pages, with permission granted.
	#[default]
	Pages,
	/// A camera exists but the permission prompt is denied.
	Denied,
}

impl FakeCamera {
	fn session_opts(self) -> Result<NewSessionOptions> {
		let mut args = vec!["--use-fake-device-for-media-stream".to_string()];
		match self {
			Self::Pages => {
				args.push("--use-fake-ui-for-media-stream".into());
				args.push(format!(
					"--use-file-for-fake-video-capture={}",
					pages_video()?.display()
				));
			}
			Self::Denied => args.push("--deny-permission-prompts".into()),
		}
		NewSessionOptions::default().with_extra_args(args).xok()
	}
}

/// The app served and open in a browser. [`Self::kill`] fails on any console
/// error the page logged, so every test also proves the app ran cleanly.
pub struct BookScan {
	page: PageHarness,
	console: Collector<ConsoleEntry>,
	query: String,
}

impl BookScan {
	/// Serve the app and open `/?{query}` with the [`FakeCamera::Pages`] camera.
	pub async fn visit(query: &str) -> Result<Self> {
		Self::visit_with(FakeCamera::default(), query).await
	}

	/// [`Self::visit`] with a chosen camera.
	pub async fn visit_with(camera: FakeCamera, query: &str) -> Result<Self> {
		let page = PageHarness::serve_with_opts(
			RouterPlugin,
			app_router()?,
			camera.session_opts()?,
		)
		.await?;
		let console = page.console().await?;
		let mut scan = Self {
			page,
			console,
			query: query.to_string(),
		};
		scan.open().await?;
		Ok(scan)
	}

	/// Reload the page with the same query, keeping its storage.
	pub async fn reload(&mut self) -> Result { self.open().await }

	/// Navigate to `/?{query}`, wait for the app to finish booting (its camera
	/// started or failed) and start recording events.
	async fn open(&mut self) -> Result {
		self.page.goto(&format!("/?{}", self.query)).await?;
		self.page.try_find("body[data-ready]").await?;
		self.page.evaluate(&recorder_script()).await?;
		Ok(())
	}

	/// Every recorded event of `kind`, oldest first, each its detail plus
	/// `type` and `time` (`performance.now()` milliseconds).
	pub async fn events(&self, kind: &str) -> Result<Vec<Value>> {
		self.page
			.evaluate(&format!(
				"window.__bookscan.filter(ev => ev.type === {kind:?})"
			))
			.await?
			.as_list()
			.cloned()
			.map_err(|err| bevyhow!("recorded events: {err}"))
	}

	/// Wait until at least `count` events of `kind` were recorded, returning them all.
	pub async fn await_events(
		&self,
		kind: &str,
		count: usize,
	) -> Result<Vec<Value>> {
		poll_ext::poll_async_with(
			async || {
				let events = self.events(kind).await?;
				match events.len() >= count {
					true => ControlFlow::Break(events),
					false => ControlFlow::Continue(()),
				}
				.xok()
			},
			EVENT_TIMEOUT,
			poll_ext::DEFAULT_INTERVAL,
		)
		.await
		.map_err(|err| bevyhow!("waiting for {count} `{kind}` events: {err}"))
	}

	/// Forget every recorded event, ie to count only what follows.
	pub async fn clear_events(&self) -> Result {
		self.page.evaluate("window.__bookscan.length = 0").await?;
		Ok(())
	}

	/// Evaluate `expression` and return its value as a string.
	pub async fn eval_string(&self, expression: &str) -> Result<String> {
		self.page
			.evaluate(expression)
			.await?
			.as_str()
			.map(str::to_string)
			.map_err(|err| bevyhow!("`{expression}`: {err}"))
	}

	/// The boolean dom property `name` of the first `selector` match, ie `hidden`.
	pub async fn flag(&self, selector: &str, name: &str) -> Result<bool> {
		self.page
			.evaluate(&format!(
				"document.querySelector({selector:?})[{name:?}]"
			))
			.await?
			.as_bool()
			.map_err(|err| bevyhow!("`{selector}`.{name}: {err}"))
	}

	/// The `data-state` the app mirrors onto `<body>`.
	pub async fn state(&self) -> Result<String> {
		self.eval_string("document.body.dataset.state").await
	}

	/// The page counter's value.
	pub async fn count(&self) -> Result<usize> {
		self.eval_string("document.getElementById('count').textContent")
			.await?
			.parse::<usize>()
			.map_err(|err| bevyhow!("page count: {err}"))
	}

	/// Start scanning and wait for `pages` photos.
	pub async fn scan(&self, pages: usize) -> Result<Vec<Value>> {
		self.page.click("#start").await?;
		self.await_events("captured", pages).await
	}

	/// Pause the scan, returning once it has [settled](Self::settle).
	pub async fn pause(&self) -> Result {
		self.page.click("#start").await?;
		self.state().await?.xpect_eq("paused");
		self.settle().await
	}

	/// Stop the scan, returning once it has [settled](Self::settle).
	pub async fn stop(&self) -> Result {
		self.page.click("#stop").await?;
		self.state().await?.xpect_eq("idle");
		self.settle().await
	}

	/// Wait until every photo already being taken is stored and in the gallery.
	/// A photo under way as the scan pauses or stops is kept, so only from here
	/// does the number of pages hold still.
	pub async fn settle(&self) -> Result {
		poll_ext::poll_async_with(
			async || {
				match self.page.evaluate(SETTLED).await?.as_bool()? {
					true => ControlFlow::Break(()),
					false => ControlFlow::Continue(()),
				}
				.xok()
			},
			EVENT_TIMEOUT,
			poll_ext::DEFAULT_INTERVAL,
		)
		.await
		.map_err(|err| bevyhow!("waiting for the last photo: {err}"))
	}

	/// The average colour of every stored page, oldest first, read back from
	/// IndexedDB through the app's own store module.
	pub async fn stored_colors(&self) -> Result<Vec<[u8; 3]>> {
		let colors = self
			.page
			.evaluate(
				r#"(async () => {
				const { Store } = await import("/js/store.js");
				const records = await (await Store.open()).list();
				return Promise.all(records.map(async ({ blob }) => {
					const bitmap = await createImageBitmap(blob);
					const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
					const cx = canvas.getContext("2d");
					cx.drawImage(bitmap, 0, 0);
					const { data } = cx.getImageData(0, 0, bitmap.width, bitmap.height);
					const sum = [0, 0, 0];
					for (let i = 0; i < data.length; i += 4) {
						sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2];
					}
					const pixels = data.length / 4;
					return sum.map(channel => Math.round(channel / pixels));
				}));
			})()"#,
			)
			.await?;
		colors.into_serde().map_err(|err| bevyhow!("colors: {err}"))
	}

	/// Close the browser and server, failing on any console error the page logged.
	pub async fn kill(self) -> Result {
		let errors = self
			.console
			.drain()
			.into_iter()
			.filter(ConsoleEntry::is_error)
			.map(|entry| entry.text)
			.collect::<Vec<_>>();
		self.page.kill().await?;
		if !errors.is_empty() {
			bevybail!("the page logged console errors:\n{}", errors.join("\n"));
		}
		Ok(())
	}
}

impl core::ops::Deref for BookScan {
	type Target = PageHarness;
	fn deref(&self) -> &Self::Target { &self.page }
}

/// The index of the [`PAGE_COLORS`] entry nearest `color`, if within JPEG
/// tolerance of it.
pub fn page_of(color: [u8; 3]) -> Option<usize> {
	const TOLERANCE: i32 = 40;
	PAGE_COLORS.iter().position(|page| {
		page.iter().zip(color).all(|(&expected, actual)| {
			(expected as i32 - actual as i32).abs() <= TOLERANCE
		})
	})
}

/// This directory served as static files, the router `main.bsx` declares
/// minus its https and logging, which tests on loopback need neither of.
fn app_router() -> Result<impl Bundle> {
	let dir = AbsPath::new(PathBuf::from(env!("CARGO_MANIFEST_DIR")))?;
	(FsStore::new(dir), Router::default(), children![
		route::new("", ServeBlobs::default().into_snippet_bundle())
	])
		.xok()
}

/// Records every `bookscan:*` event into `window.__bookscan`, and for
/// [`BookScan::settle`] the photos under way, each capture beat ending in one
/// `captured` or `skipped`, and the pages the gallery should show.
fn recorder_script() -> String {
	let types =
		Value::new_list(EVENT_TYPES.iter().copied()).to_json_string();
	format!(
		"window.__bookscan = [];
		for (const type of {types}) {{
			document.addEventListener('bookscan:' + type, ev =>
				window.__bookscan.push({{ ...ev.detail, type, time: performance.now() }}));
		}}
		window.__bookscanInFlight = 0;
		window.__bookscanPages = new Set();
		const on = (type, func) =>
			document.addEventListener('bookscan:' + type, ev => func(ev.detail));
		on('beat', ({{ capture }}) => {{ if (capture) window.__bookscanInFlight += 1; }});
		on('skipped', () => {{ window.__bookscanInFlight -= 1; }});
		on('captured', ({{ id }}) => {{
			window.__bookscanInFlight -= 1;
			window.__bookscanPages.add(id);
		}});
		on('removed', ({{ id }}) => window.__bookscanPages.delete(id));
		on('cleared', () => window.__bookscanPages.clear());"
	)
}

/// The fake camera's video, written once per process: a y4m file looping
/// through [`PAGE_COLORS`], each page held for half a second.
fn pages_video() -> Result<PathBuf> {
	static PATH: OnceLock<PathBuf> = OnceLock::new();
	if let Some(path) = PATH.get() {
		return Ok(path.clone());
	}
	let path = std::env::temp_dir()
		.join(format!("book-scan-pages-{}.y4m", std::process::id()));
	fs_ext::write(&path, y4m_pages(320, 240, 10, 5))?;
	Ok(PATH.get_or_init(|| path).clone())
}

/// A 4:2:0 y4m video at `fps`, each of [`PAGE_COLORS`] held for `frames` frames.
fn y4m_pages(
	width: usize,
	height: usize,
	fps: usize,
	frames: usize,
) -> Vec<u8> {
	let mut out =
		format!("YUV4MPEG2 W{width} H{height} F{fps}:1 Ip A1:1 C420jpeg\n")
			.into_bytes();
	let luma = width * height;
	let chroma = luma / 4;
	for [red, green, blue] in PAGE_COLORS {
		// full range bt.601, the jpeg flavour of yuv
		let (red, green, blue) = (red as f32, green as f32, blue as f32);
		let y = 0.299 * red + 0.587 * green + 0.114 * blue;
		let u = 128. - 0.168736 * red - 0.331264 * green + 0.5 * blue;
		let v = 128. + 0.5 * red - 0.418688 * green - 0.081312 * blue;
		for _ in 0..frames {
			out.extend_from_slice(b"FRAME\n");
			out.extend(std::iter::repeat_n(y.round() as u8, luma));
			out.extend(std::iter::repeat_n(u.round() as u8, chroma));
			out.extend(std::iter::repeat_n(v.round() as u8, chroma));
		}
	}
	out
}
