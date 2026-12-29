# Raven

Raven is a Rust CLI for editing and analyzing video with FFmpeg. Render a JSON job, review contact sheets or find wipes, cuts and graphic changes in a finished video.

```sh
cargo build --release --manifest-path engine/Cargo.toml
engine/target/release/raven analyze video.mp4 > analysis.json
```

See the [engine guide](engine/README.md) for setup and commands, the [editing skill](plugin/skills/raven-video/SKILL.md) for job examples and the [benchmarks](BENCHMARK.md) for measurements. The [HyperFrames bridge](ENGINE.md) is optional.
