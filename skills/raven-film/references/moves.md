# From one picture to the next

`moves.js` lies in every new film. A move is worth it when it says something: the thing people look at survives the change, or its own shape makes the change. Before choosing one, name the two pictures and what connects them. If nothing does, a plain cut on the beat is better. One strong move used once is remembered; five in a row look like a demo reel.

```js
const seed = layer((g) => { … });   // a picture, painted once
const wood = layer();               // or painted again for every t
function draw(t) {
  paintWood(wood.getContext("2d"), t);
  spread(g, seed, wood, ramp(t, 2, 2.6, ease.soft), (x, y) => Math.hypot(x - 0.5, y - 0.5) / 0.71);
}
```

| Move                                                   | It says                                                                                                    | Try                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------- |
| `pixelCut(g, a, b, p, { x, y, cell })`                 | the same thing seen anew; `x, y` is the detail that stays                                                  | 0.3 s                 |
| `spread(g, a, b, p, order, { soft, edge, width })`     | something takes over, in the order **you** compute: from a button, along a river, by brightness of a photo | 0.4 to 1 s            |
| `dots(g, a, b, p, order, { cell, reach })`             | the same, printed: news, posters, craft                                                                    | 0.5 s                 |
| `seam(g, a, b, p, { at, along, bend })`                | what was behind this all the time                                                                          | 0.3 to 0.6 s          |
| `bands(g, a, b, p, { cuts, along, order, back })`      | many things change over, one after another; cut along real rows or columns                                 | 0.5 s                 |
| `pour(g, a, b, p, { n, size, swirl, late })`           | this is made of that; both layers empty behind the shape                                                   | 0.8 to 1.2 s          |
| `inside(g, picture, (m) => …)`                         | a world inside a word or the logo; grow the shape until it is the frame                                    | as long as it is read |
| `textAlong(g, text, points, u, { closed, gap, lift })` | words that travel: a road, a wire, the edge of the icon (`outline`)                                        |                       |

`p` is yours: ease it, hold it halfway, run it backwards, drive it with the music. Fast moments want `__shutter`. Combine moves with the drawing itself, change them, or write one that only this film could have. That one is usually the best.
