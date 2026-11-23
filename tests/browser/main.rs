//! The book scan app driven in headless chromium over a fake camera, one
//! module per feature area. Needs `chromedriver` and `chromium` on `PATH`:
//! ```sh
//! cargo test --test browser
//! ```
beet::test_main!();

mod boot;
mod content;
mod controls;
mod cues;
mod export;
mod persistence;
mod rhythm;
