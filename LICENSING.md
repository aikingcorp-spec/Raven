# Licensing

| Part                                    | License                                                                                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everything outside `enterprise/`        | [Apache-2.0](LICENSE). Use it commercially, change it and ship it.                                                                                             |
| `enterprise/`                           | [Raven Enterprise License](enterprise/LICENSE). Commercial use needs an agreement. The folder holds no modules yet.                                            |
| `engine/assets/*.ttf`                   | [Open Font License](engine/assets/OFL.txt)                                                                                                                     |
| `film/assets/fonts/*.ttf`               | [Open Font License](film/assets/README.md)                                                                                                                     |
| `film/assets/selfie.onnx`               | Apache-2.0, Google MediaPipe ([source](film/assets/README.md))                                                                                                 |
| `film/assets/paint.wasm`                | Apache-2.0, built from `paint/`; contains parts of the [Blood](https://github.com/anomalyco/blood) runtime, MIT                                                |
| Canvas drawer, fetched by the installer | MIT [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) with BSD [Skia](https://skia.org)                                                                |
| Speech model, fetched on first use      | Apache-2.0 [Cabin](https://huggingface.co/doanhlt/cabin-asr-vi-zipformer-offline-r3) and sherpa-onnx, MIT [Silero VAD](https://github.com/snakers4/silero-vad) |
| FFmpeg in the release bundle            | GPL, because it contains x264. Its license is in the bundle and `engine/ffmpeg.sh` shows how it is built.                                                      |

A file with its own license notice follows that notice. By contributing you agree that your change is licensed under the terms of the folder it lands in.
