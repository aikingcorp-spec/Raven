# Assets

`selfie.onnx` is the general selfie segmentation model of [Google MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter), Apache-2.0, converted to ONNX by [onnx-community](https://huggingface.co/onnx-community/mediapipe_selfie_segmentation). It answers one question: which parts of a picture belong to a person. It does not recognise anyone, and nothing leaves the computer.

Fonts, all under the [SIL Open Font License 1.1](https://openfontlicense.org) and complete for Vietnamese:

- `Anton-Regular.ttf`, copyright 2020 The Anton Project Authors
- `PlayfairDisplay.ttf`, `PlayfairDisplay-Italic.ttf`, copyright 2017 The Playfair Display Project Authors

`paint.wasm` holds the loops over every pixel of a speaker reel, built from [`paint/`](../../paint). It contains parts of the Blood runtime, [MIT](BLOOD-LICENSE.txt).
