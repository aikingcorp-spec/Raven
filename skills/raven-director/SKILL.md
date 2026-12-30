---
name: raven-director
description: Direct a whole video with whatever video tools the user already has, through MCP, a CLI or their own API key. Turns an idea into shots, references and orders for each tool, checks every clip that comes back and joins the best takes. Use for AI films from a script, commercials, launch videos, expert reels, graphic stories, motion graphics, 3D and UGC style ads.
---

# Direct a film with the user's own tools

You are the director. The user's tools are the crew. `film direct` keeps the film as data in one `movie.json`: which shots exist, what must stay the same, what each tool can do, what came back and why a take was refused. It never calls a service and never sees a key. You place the orders with the tools you have.

If `film` is missing, install it with the block at the end.

## Work in this order

1. **Choose the kind.** `film recipes` lists them, `film recipes product-ad movie.json` writes a starter and prints its rules. Change, add or drop beats when the idea needs it.
2. **Write a card for each video tool you can call** in `tools`. Read the tool's own description or schema for its limits. [references/tools.md](references/tools.md) explains the fields. Never fill in a limit you did not read. Write the tool the user prefers first; the first one that can do a shot gets it.
3. **Collect what must stay the same** in `assets`: people, product, place, style. Use the user's real pictures for a real product. For a place that returns, make one careful wide still with the people in it, look at it, and use it as `place`.
4. **Write the shots**, then `film direct movie.json`. It returns one order for each unit: tool, files in order, prompt, seconds and cost, or what stands in the way.
5. **Watch it before you pay**: `film cut movie.json draft.mp4 --draft` shows grey layouts and cards at the real length. Fix the story here, where it is free. Show the user the draft and the price, and wait for a yes before the first paid order.
6. **Order one unit first**, the hardest one with the main person, in the cheapest quality the tool has. Then the rest.
7. `film take movie.json UNIT clip.mp4 --cost N` files the clip, measures it and draws a sheet: references on top, the clip below. **Look at the sheet.** Then `film keep movie.json UNIT 1`, or `film keep movie.json UNIT 1 --no "her jacket turned blue"`. `film direct` hands you those reasons with the next order: change one thing in the references or in `show`, not everything.
8. After two refused takes of the same unit stop and change the method: fewer actions, another way, an edit of the best take, or a real clip. Ask the user before you go over the agreed price.
9. `film cut movie.json film.mp4`, then `film study film.mp4 report`, look, fix, send.

## movie.json

```json
{
  "recipe": "product-ad",
  "look": "late evening, one warm lamp, 35 mm film grain",
  "tools": {
    "my-video-tool": {
      "via": "MCP server example",
      "ways": ["text", "first", "refs", "extend"],
      "seconds": [4, 15],
      "images": 9,
      "videos": 3,
      "multi": true
    }
  },
  "assets": {
    "lan": {
      "is": "person",
      "files": ["lan-front.png", "lan-side.png"],
      "about": "Lan, 30, grey apron"
    },
    "cup": { "is": "product", "files": "cup.png", "about": "the paper cup" },
    "shop": { "is": "place", "files": "shop-wide.png", "about": "a tiny shop" }
  },
  "shots": [
    {
      "id": "hook",
      "scene": "night",
      "seconds": 4,
      "show": "{lan} sets {cup} down hard. Coffee jumps over the rim.",
      "uses": ["shop"]
    },
    {
      "id": "face",
      "scene": "night",
      "seconds": 4,
      "show": "Close on {lan}. She almost laughs.",
      "uses": ["shop"]
    },
    {
      "id": "end",
      "seconds": 3,
      "way": "graphics",
      "show": "Name and price",
      "text": "Mộc Coffee"
    }
  ],
  "sound": [{ "src": "music.mp3", "gain_db": -14, "fade_out": 1 }]
}
```

- `show` is what we see: one action with a visible end, in your own words. `{lan}` puts the reference in and numbers it. `uses` adds references the sentence does not name.
- `scene`: shots in one place and time. A tool with `multi` makes them in one go, which keeps people and light alike better than separate clips.
- `way` is chosen for you. Set it to insist: `text` `first` `refs` `edit` `extend` `avatar`, or made without a video model: `graphics` `screen` `footage`. File those clips with `take` as well.
- `continues: true` goes on from the shot before without a cut. `source` is a clip to edit.
- `say` is spoken word for word, `voice` names a voice in `assets`. `text` is lettering that Raven draws. Prices, names and claims always belong there.
- `real: true` marks a picture of a real person. Use one only with their consent. Some tools refuse such pictures; the plan then says so.
- `assets.x.is`: `person` `product` `place` `style` are pictures, `motion` is a clip to borrow camera and timing from, `voice` and `rhythm` are sounds. Without `files`, `about` describes it in words.
- `sound: false` on a shot drops the sound of its clip; a number changes its level in dB.

## Hold the camera with a layout

When a camera move or a position matters, add `block`. Raven draws a grey clip with plain figures, and the order attaches it as the video to follow. Metres; y is up; `turn` in degrees, 0 looks toward +z.

```json
"block": {
  "camera": [{ "t": 0, "at": [2.5, 1.6, 3.5], "look": [0, 1.2, 0] }, { "t": 4, "at": [1.2, 1.5, 2.2], "look": [0, 1.4, 0] }],
  "things": [
    { "is": "person", "path": [{ "t": 0, "at": [-1, 0, 0], "turn": 90 }, { "t": 3, "at": [0, 0, 0], "turn": 0 }] },
    { "is": "box", "size": [1.6, 0.8, 0.7], "at": [0, 0, 0.6] }
  ]
}
```

Leave it out for faces, small gestures and simple shots. It can make acting stiff, and a good sentence is enough there. Compare one take with and one without before you use it through a film.

## Judgment

- Drawn, recorded and filmed parts carry facts. Generated parts carry mood, people and places. Never let a model invent an interface, a price or a customer.
- Two to four references a shot, each with one job. More only when you can name the job.
- Change the size or the angle clearly between neighbouring shots. Cut while something still moves.
- For one person who talks to the camera, make the speech in one take and finish with `film reel` (skill raven-reel).
- Say plainly in your report which parts are generated.

## Install

Linux, about 200 MB, no root. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.3.0/install.sh &&
  echo "1c41b1e555efb69b08abb282ff7d88390764e48876eea8939a4752ee8ba9a021  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```
