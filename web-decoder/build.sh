#!/bin/sh
# Rebuilds src/player/web/decoder.wasm. Only needed after changing decode.rs or
# this folder. First time: rustup target add wasm32-unknown-unknown
set -e
cd "$(dirname "$0")"
RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/sonara_web_decoder.wasm ../src/player/web/decoder.wasm
