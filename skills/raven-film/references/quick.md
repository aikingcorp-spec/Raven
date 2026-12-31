# Quick product films from ready-made scenes

You write words and choose scenes. `film` handles camera, light, type, transitions, motion blur, music and effects.

1. Collect facts, the logo, the brand colour and any characters. Never invent product claims, prices or customers.
2. `film blocks` lists the scenes and their fields.
3. Write `script.json`, then `film build script.json scene-1`. Fix every error, and each warning unless you have a reason.
4. `film still scene-1/index.html sheet.png --cols 4 T...` with two or three times per scene from the list that `build` printed. Fix wording that is cut, tiny, untrue or dull, and build again.
5. `film make script.json film.mp4` in the background, as in the skill.

`film build` writes ordinary HTML: `index.html` can be edited and rendered with `film final`.

## Script

```json
{
  "bpm": 90,
  "mood": "warm",
  "brand": {
    "name": "…",
    "accent": "#d9822b",
    "logo": "logo.svg",
    "recolor": "#1a1a1a",
    "mark": "mark.svg",
    "characters": { "bee": "bee.svg" }
  },
  "scenes": [
    { "type": "rush", "items": ["…"] },
    { "type": "end", "line": "…", "url": "…" }
  ]
}
```

- `accent` sets every colour of the film. `mark` is the small symbol; its outline also opens the last scene. `recolor` is the dark colour in the logo that must turn light on dark scenes.
- `mood`: `warm`, `bright` or `deep` music. `bpm` 80 to 100 suits most films.
- Characters are SVG files. A group whose id ends in `eyes` blinks.
- Every scene may set `beats` (length), `look` (`brand` `cool` `warm` `bright` `paper`) and `via`, how it arrives: `cut`, `iris` (a circle opens from the last action), `shape` (the mark opens), `whip`, `match` (into `route`). Leave them out at first: the defaults are chosen to work.

## What makes it good

- 20 to 35 seconds, 6 to 9 scenes: hook, answer, proof, turn, relief, close. Cut a scene before you squeeze one.
- Tell one story with one person and one task from start to finish. The same order, name or number returns in later scenes, and the arithmetic is right.
- Hook with the viewer's own problem in their own words, not with the product name.
- One idea a line. Titles up to 6 words, rows up to 5, results up to 6. Say it the way a person would say it aloud, in the viewer's language with correct accents.
- Close with `end` (phone over a horizon) or `cast` (the characters, large). Pick the one that fits the story.
- In `decision`, give `message`: people trust an approval when they can read what goes out.
- `tour` shows several helpers handing work on. `decision` is the moment of tension: use it once, late, for something that matters.
- Change `look` between neighbours. Dark after bright after paper keeps the eye awake.
- The last line promises one thing. The address stands alone.
