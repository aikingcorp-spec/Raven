# film

Draw a film of your own, or write a short script and fill ready-made scenes. The [skill](../skills/raven-film/SKILL.md) is the guide for both.

```sh
npm ci
export PUPPETEER_EXECUTABLE_PATH=/path/to/chrome-headless-shell   # regular Chrome also works, slower
node film.mjs new my-film icon.svg                     # an empty film with tools and your drawing
node film.mjs sound                                    # what sound.json can say
node film.mjs blocks                                   # scenes and their fields
node film.mjs make ../examples/film/script.json moc.mp4
```

`film reel` with a `look` runs the [MediaPipe selfie segmenter](assets/README.md) on the CPU, without a browser.

`raven` and `ffmpeg` must be on `PATH`. [quick.md](../skills/raven-film/references/quick.md) explains the script and how to write a good one. Each scene is one file in [kit/blocks](kit/blocks): `fields` documents it, `build` makes its markup, `draw` paints one moment, `cues` places its sounds and `blur` marks its fast moves. Copy one to add your own.

`film new` starts a film that is one HTML page: canvas, SVG, CSS 3D, anything a browser draws. [motion.js](kit/motion.js) helps with timing, shapes and type and has no style of its own. [moves.js](kit/moves.js) holds [transitions](../skills/raven-film/references/moves.md); their ideas follow [Cinetic Studio](https://github.com/Leonxlnx/cinetic) by Leon Lin (MIT), the code is our own. Everything the page loads must be a local file.

## Scene contract

```html
<main
  id="root"
  data-composition-id="film"
  data-width="1920"
  data-height="1080"
  data-duration="20"
  data-fps="30"
>
  …
</main>
<script>
  window.__timelines = {
    film: {
      paused: () => true,
      seek(t) {
        /* draw the whole picture for second t */
      },
    },
  };
</script>
```

- `seek(t)` must give the same picture for the same `t`, in any order. Two browser pages draw alternate frames. Do not use timers, CSS transitions, `Math.random()` or state carried from the last frame. A paused GSAP timeline also works.
- Load images with `<img>` in the page so they are ready before the first frame. For real footage, export numbered pictures and draw the one that matches `t`.
- `window.__shutter = [[from, to, samples], …]` adds real motion blur to `final` during those seconds. Samples are 4, 6 or 12, and each count must divide the largest one. Cost grows with the count, so mark only fast moves.
- Sound is one WAV file as long as the film. `final` sets its loudness to -14 LUFS.

## Without a browser

`film final` draws a film itself when `#film` holds one opaque 1920x1080 canvas and the page asks the browser for nothing else than canvas 2D, SVG outlines, pictures and fonts. [canvas/page.mjs](canvas/page.mjs) is that small page; [Skia](https://github.com/Brooooooklyn/canvas) paints. Eight frames are compared with the browser first, if there is one. Whatever is unknown or looks different goes to the browser. `FILM_CANVAS=off` always uses the browser, `FILM_CANVAS=only` never and says why.

## Learn from an edit

`film learn VIDEO score.json` measures a finished video: cuts, flashes, whips, the camera path of every shot, what enters it and where, and the beat. Nothing of its picture or sound is kept. `film remake score.json DIR pictures…` makes a film page that plays the score with other pictures; people are cut out of photos on this computer for depth and framing. `tests/learn.sh` draws an edit with known answers and reads it back.

## Tidying

`film` writes down the drafts, stills and folders it makes in `~/.local/state/raven`. `film tidy on 7` removes them seven days after their last change, at the next film command; `film tidy off` stops that and is the default. A file that was replaced or edited since, a folder with a finished film in it and everything `film` did not make stay. Folders of runs that were killed go in any case.

## Speed

A 1080p frame takes 0.2 to 0.6 seconds on two CPUs. Large blurred layers, many stacked 3D layers and noise textures cost the most. Work with `still` and `draft`, and export `final` once.

`film study` also works on your own draft. It shows whether cuts land on the sound, where the picture stands still and where the frame is mostly black. Give each of those stretches a reason or fix it.
