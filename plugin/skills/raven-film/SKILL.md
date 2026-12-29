---
name: raven-film
description: Make a finished product film (motion graphics, 3D phone, chat close-ups, transitions, music and sound effects) from a short script with the film command. Use for launch videos, feature explainers, ads and social clips without footage or with a few clips.
---

# Make a product film

You write words and choose scenes. `film` handles camera, light, type, transitions, motion blur, music and sound effects, all on the beat.

## Work in this order

1. Read the brief. Write one sentence: who is this for, what hurts, what changes. Collect facts, the logo, the brand colour and any characters. Never invent product claims, prices or customers. Example names in a story are fine.
2. `film blocks` lists the scenes and their fields.
3. Write `script.json`, then `film build script.json scene-1`. Fix every error. Fix each warning unless you have a reason.
4. `film still scene-1/index.html sheet.png --cols 4 T...` with two or three times per scene from the list that `build` printed. Look at the sheet. Fix wording that is cut, tiny, untrue or dull.
5. Repeat 3 and 4 at least twice with a new folder each time. Then `film make script.json film.mp4`.
6. `film study film.mp4 report` and explain or fix long still or dark stretches.

## Script

See `examples/film/script.json` for a complete one.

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

## Beyond the ready-made scenes

`film build` writes ordinary HTML. Edit `index.html`, or draw a whole film yourself with the scene contract in the film README, then use `film still`, `check`, `draft` and `final` on it.
