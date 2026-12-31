---
name: raven-film
description: Create motion graphics and animated films with sound - logo and icon animation, launch and brand films, explainers, ads, title sequences, social clips - drawn from an own idea with the film command. Also makes quick product films from ready-made scenes.
---

# Make a film

You are the director, designer and animator. `film` gives you an empty 1920x1080 stage where every frame is a function of time, tools for motion, a sound maker, a way to look at your work and a renderer. What happens on the stage is yours. Nothing here is a recipe: skip, reorder or break any of it when the film gets better.

## Set up once

Run `film`. If the command is missing, or it later says it needs a browser, install it (Linux, no root). It uses the Node and the Chrome or Chromium of the computer and downloads only what is missing, 30 to 200 MB. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.7.0/install.sh &&
  echo "b816a0313ee4c47d203b27d2c89f173f15fe46b2ad09536e496046d3c89f7df0  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```

## Find the film first

Look hard at what you were given. Open the icon or picture. What is it made of, what could it turn into, how would it move if it were alive, what is the one thing about this subject nobody else could show? Then think of a few films that differ in kind, not in colour, and make the one you would stop scrolling for. The first idea that comes to mind is usually the one everybody has.

An open request ("something wild with our icon") is an invitation: decide, and surprise. Ask only when a wrong guess would waste the film. If you made films for this user before, look at them, and make something they have not seen.

It is worth writing down for yourself: the idea in one sentence, how it begins, how it turns, the picture people will remember, and what the sound does there. Never invent claims, prices or customers.

## Draw it

```sh
film new my-film icon.svg photo.png     # empty film with your drawings inside
film still my-film/index.html look.png --cols 4 0.2 0.8 1.5 2.4
film sound                              # what the sound maker can do
film sound my-film/sound.json my-film/sound.wav
film draft my-film/index.html draft.mp4 my-film/sound.wav
film final my-film/index.html film.mp4 my-film/sound.wav
```

`index.html` is an ordinary page with one function, `draw(t)`. Use anything a browser can draw: canvas, SVG, CSS 3D, masks, blend modes, filters, type, photos, video exported to numbered pictures, any library or font you save next to it. Everything must be a local file.

`motion.js` is there for you, short enough to read: `spring`, `keys` and `ramp` for timing, `noise` and `hash` for natural irregularity, `outline`, `morph`, `along` and `line` to take a drawing apart, turn it into another shape or send things along it, `letters` for type, `camera` for a world larger than the frame, `art("icon")` for a copy of your drawing. Change it or write your own. `moves.js` gets you from one picture to the next in ways a cut or a fade cannot: [references/moves.md](references/moves.md).

Fast moments want real motion blur: list them in `window.__shutter` at the end of the page. It shows only in `final`, so render a short piece early if much depends on it; 12 pictures a frame are smooth, 4 can show steps on hard edges.

Sound can come from `sound.json`, from your own notes, or from any WAV you have. Silence is a sound too. `final` sets the loudness, so only the balance is yours to judge.

## Look, and be hard to please

You cannot judge a film from its code. Look at stills all the time: a dozen moments across the film, then a burst of neighbouring frames (1.00 1.07 1.13 1.20) where something fast happens. Watch the draft with `film study draft.mp4 report`. Then ask:

- With the name covered, could this film belong to anyone else? Then the idea is not in it yet.
- Does the first second already move and make one curious?
- Is there a moment worth sending to a friend? Does everything before it build to it?
- Does one thing lead to the next, or do slides follow each other?
- Does movement have weight: anticipation, overshoot, things that follow late, things that rest?
- Are light, depth, colour and type a decision, or what the browser does by default?
- Do sound and picture hit together?

Redo the weakest part until you would sign it. A big change late is cheaper than an average film.

Text needs time to be read and room at the edges; `film check` finds page text that overlaps, leaves the frame or is tiny; it cannot read canvas, so look at that yourself. A 1080p frame takes 0.2 to 0.6 seconds on a small computer. A film that is one canvas with everything drawn on it renders fastest, about 0.1 seconds a frame, because no browser is needed. Large blurs, many 3D layers and noise textures cost the most, and grain over the whole picture makes a large file.

## Making the film takes minutes

30 seconds of film take 4 to 10 minutes on a small computer, longer than one command may run. Tell the user the wait first. Start it in the background, then wait in steps in the same turn:

```sh
nohup film final my-film/index.html film.mp4 my-film/sound.wav </dev/null >film.log 2>&1 &
echo $! >film.pid
```

```sh
timeout 200 tail --pid="$(cat film.pid)" -n 2 -f film.log   # repeat until it ends by itself
```

The log shows the time left. `film.mp4` appears only when it is complete. Make one film at a time.

Send the film as a file, with one sentence on the idea. If it is too large: `film fit film.mp4 small.mp4 --max-mb N`.

## Leave the computer tidy

Stills, drafts and folders from `film build` and `film study` add up. After you delivered, turn on tidying once: `film tidy on 7` removes them seven days after their last change. Pick other days if the user comes back to films later, or `film tidy off` when they want to keep everything; tell them in half a sentence what you chose. `film tidy` shows what is there and `film tidy now` clears it at once. Finished films, the user's files and film folders you can still edit are never touched; `--projects` includes those folders, so ask first.

## When it only has to be quick

For a plain product explainer (chat, phone, order, notification) twelve ready-made scenes can be filled from a short script: [references/quick.md](references/quick.md). Films made that way look alike, so do not use it when someone asks for something creative, and do not borrow its story.
