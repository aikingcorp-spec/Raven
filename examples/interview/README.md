# Cutaway and subtitle example

Use Node 24, FFmpeg with libass, curl and sha256sum. From this directory:

```sh
bash prepare.sh
node edit.mjs Sarah_Jones.mp4 ISS_Airglow.mp4 output.mp4
```

The preparation script downloads two [NASA Goddard GOLD resources](https://svs.gsfc.nasa.gov/12825/) and [Noto Sans Bold](https://github.com/notofonts/noto-fonts) and checks their hashes. The 20-second educational excerpt retains the English speaker audio, replaces the picture twice with ISS footage and burns in Vietnamese captions translated from the supplied English transcript. The original files are external. See [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) before reuse. No endorsement is implied.

Edit source offsets and cutaway ranges in edit.json (seconds). The Vietnamese subtitles, credits and speaker identification in vi.ass use output time. Recheck these cues after changing the edit. After building Raven, run `bash tests/interview.sh` at the repository root to render the original fixture and compare detected cuts with the edit plan.
