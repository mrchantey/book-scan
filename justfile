# the beet checkout this project builds against
beet := "../beet"

# serve the app over https on every interface, for a phone on the LAN
serve:
	cargo run --manifest-path {{beet}}/Cargo.toml -p beet-cli --features secure -- --entry=main.bsx

# run the browser tests, ie `just test --watch`
test *args:
	cargo test --test browser -- {{args}}
