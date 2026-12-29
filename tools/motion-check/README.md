# Motion films

Draw a film as one HTML page and export it with `film`. The page can use CSS 3D, SVG and canvas. Everything it loads must be local files.

```sh
npm ci
export PUPPETEER_EXECUTABLE_PATH=/path/to/chrome
node film.mjs --help
```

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

## Speed

A 1080p frame takes 0.2 to 0.6 seconds on two CPUs. Large blurred layers, many stacked 3D layers and noise textures cost the most. Work with `still` and `draft`, and export `final` once.

`film study` also works on your own draft. It shows whether cuts land on the sound, where the picture stands still and where the frame is mostly black. Give each of those stretches a reason or fix it.
