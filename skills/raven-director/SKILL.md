---
name: raven-director
description: Plan and make a multi-shot film with AI pictures or AI video so that people, places, sides, looks, props and light fit from shot to shot. Use before writing any prompt for a story, ad or scene with two or more generated shots.
---

# Direct generated shots

Do not write prompts. Describe the place and the people as numbers, and `director` finds the cameras, writes the prompts, draws a layout picture for every shot and knows the right answers when it checks the result.

Run `director --help`. If the command is missing, install it with the block at the end.

## Work in this order

1. Say the story in one sentence: who wants what, what changes. Then list the shots. One action a shot, 3 to 6 seconds.
2. Write `story.json` (below). Draw the room as a floor plan in your head: metres, x to the right, y away from you. Put people where the scene needs them, 0.8 to 1.5 m apart when they talk.
3. `director check story.json`. Fix every error. Fix a warning or have a reason.
4. `director board story.json board-1` and look at `sheet.png`. It is free, so change the story and make a new board until the film works as a grey drawing. If it is dull in grey it will be dull in colour.
5. `director cast board-1 --media media.json` makes one character sheet for each person and one empty picture for each side of a room the film looks at. Look at them: every later picture copies them. They stay in `refs/` for the next board.
6. Stills, then clips. Never make a clip from a still that was not accepted: a still costs cents, a clip costs dollars.
7. `director cut board-N`, then `raven render`.

## Two ways to make the media

- A media file with providers and prices exists: `director draw board-N --media media.json --budget USD`, then `director film` with the same options. Ask the user for the amount before the first paid call. `--dry` shows the price.
- You have an image or video tool yourself (MCP, built in): set the provider kind to `hand`. `draw` writes `SHOT-picture.request.json`. Give your tool that prompt and those pictures in that order, unchanged. Then `director take board-N SHOT FILE`, `director ask board-N SHOT`, look at the picture, write what you see, `director answer board-N SHOT answers.json`. Answer what is visible, not what was wanted. If it fails, add the `next_try` sentence to the same prompt and make it again, at most three times. Then simplify the shot.

## story.json

```json
{
  "size": [1920, 1080],
  "fps": 24,
  "style": "one sentence about film stock, contrast and colour",
  "people": {
    "lan": {
      "text": "how the person looks, without clothes or mood",
      "height": 1.58,
      "wears": "clothes with colours"
    }
  },
  "places": {
    "shop": {
      "text": "the room in one phrase",
      "size": [6, 5],
      "walls": {
        "east": "an open street door with trees outside",
        "west": "a shelf with glass jars"
      },
      "things": {
        "counter": {
          "at": [2.1, 2.6],
          "size": [0.6, 2.6, 1.05],
          "text": "a dark wooden counter"
        }
      }
    }
  },
  "scenes": [
    {
      "place": "shop",
      "time": "late afternoon",
      "light": { "from": [6, 3.6], "text": "Low orange sun" },
      "people": {
        "lan": {
          "at": [1.4, 2.5],
          "faces": "tuan",
          "holds": { "right": "a cup" }
        },
        "tuan": { "at": [2.95, 2.5], "faces": "lan" }
      },
      "shots": [
        {
          "on": ["lan", "tuan"],
          "size": "full",
          "seconds": 4,
          "action": "They greet each other"
        },
        {
          "on": ["tuan", "lan"],
          "size": "medium-close",
          "angle": "over-shoulder",
          "seconds": 4,
          "action": "He orders",
          "say": { "who": "tuan", "line": "…" }
        }
      ]
    }
  ]
}
```

- `at` is the middle of a person or thing in metres; `size` of a thing is width, depth, height, and `lift` raises it from the floor. `faces` is a name or degrees.
- `walls` says what is on each side of the room: `north` is far (large y), `east` is right (large x). `check` names the sides the film really looks at. Without this text a generator repeats one background from every angle. `picture` for a person or place uses your own file instead.
- `on` names who the shot is about, the main person first. For `over-shoulder` the second one is the shoulder.
- `size`: `extreme-close` `close` `medium-close` `medium` `cowboy` `full` `wide`. `angle`: `front` `three-quarter` `profile` `behind` `over-shoulder` `any`. `height`: `low` `eye` `high`. `move`: `static` `push in` `pull back` `pan` `follow` `handheld`.
- A shot opens in the state the last one ended in, and its still shows that first moment. `before` changes something in the cut: `{ "lan": { "holds": { "right": "a cup" } } }`. `after` says what the shot itself changes: `{ "lan": { "at": [2, 1], "holds": { "right": null } } }`. Whatever is in neither did not happen. Hands are `left`, `right` or `both`; `null` empties one.
- `action` is acting, not plot: what the face and hands do. "He looks down, lips pressed together" beats "He is worried about money". The still shows its first moment.
- `light.from` is a point on the floor plan. Do not write left or right in `light.text`.
- Leave out the camera position. `camera_at` and `lens` exist for a reason you can name. `cross` with a reason allows a shot across the line.
- `pose`: `standing` `sitting` `walking` `lying` `crouching`.

## Judgment the numbers cannot make

- Cut on a look, a hand or a word, not when the time is up. Someone looks, then we see what they see.
- Go closer when the feeling grows and wider when it is over. Two sizes apart cuts well.
- A reaction is often stronger than the line. Show the listener.
- Hands passing things, crowds, mirrors and writing fail most. Cut from the hand that gives to the face that receives.
- Real logos, labels and screens are added later with `raven` layers, never generated.

## Install

Linux, about 200 MB, no root. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.2.0/install.sh &&
  echo "c1cc66a978f33acae03f32b0fa423a2d66402fd11eb7770407596de426b03c42  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```
