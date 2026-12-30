---
name: raven-reel
description: Turn a talking-head clip or a voice into a finished vertical reel with word captions, a hook, zooms, cutaways, numbered points, music and effects. Use for reels, TikTok, Shorts, UGC style ads and AI presenter videos, with footage from the user or from HeyGen, Higgsfield or Dreamina.
---

# Make a talking-head reel

`film reel reel.json reel.mp4` does the edit: it cuts pauses, centres the face, changes the framing with the sentences, writes the captions word by word, puts pictures on the words that name them, and mixes music under the voice. You bring the clip, the words and the taste.

If `film` is missing, install it with the block at the end.

## Work in this order

1. Decide the one thing a viewer should remember. Write the hook as what the viewer gains or fears, at most 9 words. Do not repeat the first spoken sentence.
2. Get the clip. The user's own footage is best. For an AI presenter or cutaways read `references/providers.md`. Ask before anything costs money. Never clone a real person's face or voice without their consent, and never invent reviews or results.
3. Get the words with times: a transcript JSON (`[{ "word", "start", "end" }]`, Whisper, ElevenLabs) or an SRT. An SRT works, but single words are then placed by estimate. If you have neither and no tool for it, ask the user for the script and make an SRT from the pauses.
4. `raven review clip.mp4 look` and find the face: `[across, down]` from 0 to 1.
5. Write `reel.json`, run it, then `raven review reel.mp4 check` and look at every sheet. Fix wrong words, covered faces and cutaways that do not show what is said.
6. Send the file. If it is too large to send, run it again with `--max-mb N`.

A 20 second reel takes about a minute on two CPUs. Longer ones: start in the background with `nohup … > reel.log 2>&1 &` and wait in steps.

## reel.json

```json
{
  "template": "host",
  "host": "clip.mp4",
  "words": "clip.srt",
  "face": [0.71, 0.4],
  "hook": "3 lỗi khiến quán mất khách",
  "accent": "#ffd60a",
  "broll": [
    {
      "src": "coffee.mp4",
      "in": 2,
      "at": "ly cà phê đầu tiên",
      "to": "mỗi sáng"
    }
  ],
  "end": { "text": "Lưu lại kẻo quên", "note": "@tenquan" }
}
```

| template | For                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| `host`   | One person, full frame, cutaways cover them. Advice, stories, opinions.                                           |
| `split`  | Picture above, person below. Demos, reactions, before and after.                                                  |
| `list`   | Points fill up while the person counts. Add `points: [{ "text": "Giá", "at": "spoken phrase" }]`, 3 to 5 of them. |
| `voice`  | No person. Needs `voice` (any file with sound) and `broll` for the whole length.                                  |

- `at` and `to` are words that are said, so they stay right after every cut. Seconds of the finished reel also work.
- `from` and `to` cut a piece out of a longer clip, in its own seconds. `pauses` is the longest silence that stays (0.35); `false` keeps all.
- `captions`: `box`, `pop`, `clean` or `none`. `clean` suits serious topics.
- `lines: [{ "at": "spoken phrase", "text": "bản dịch" }]` shows captions in another language.
- `music` is a file, or `false`. Without it Raven writes its own; `mood` is `bright`, `warm` or `deep`.
- `size` defaults to `[1080, 1920]`.

## Judgment

- First frame: a face in motion or the result itself. No logo, no greeting.
- One cutaway every 4 to 7 seconds, 1.5 to 3 seconds long, only when it proves or shows what is said.
- 15 to 35 seconds. Cut every sentence that the viewer would not miss.
- One accent colour. The end asks for one thing.

## Install

Linux, about 200 MB, no root. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.2.0/install.sh &&
  echo "965bda7bf69c7985c4b1c63a462fefa41a0b0222b7762acef6fa248d0e8fb88c  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```
