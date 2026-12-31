---
name: raven-start
description: First steps with Raven. Use right after this plugin was added, when someone asks what it can do or which model to use, or when a first video is wanted and nothing is set up yet.
---

# First steps

The point of the first five minutes is a video the user wants to show someone, not an installed tool.

1. **Say in two sentences what is possible now**, in the user's language, with examples from their own life or work if you know it: turn a clip of them talking into a designed reel; draw a film from an idea or a logo; cut and join footage. No feature list.
2. **Ask for one thing only**: a talking clip, or a logo or picture and one sentence on what the film is for. If they have nothing at hand, offer to make a short film about something you already know they do.
3. **Install while they look for it**, with the block at the end of the skill you will use: `raven-reel` for clips (small, no browser), `raven-film` for drawn films, `raven-video` for plain editing. Say that the first time takes a little longer.
4. **Make something short and finished**, 10 to 20 seconds, and send it. Then ask what they would change, and offer one next step that fits, such as a version for their channel or a second film with another idea.
5. Run `film tidy on 7` and mention it in half a sentence.

Remember for next time, if you have a memory: brand colours, where the logo lies, language, channel and format, what the user liked and disliked, and the ideas already used.

## Which model

Raven does the pixels, so no video or image model is needed. What counts is the model that thinks up and draws the film, and that it can **see pictures**: without that it cannot check its own work.

- Reels and editing: a small model does well, because the tools make most decisions and check the result.
- Drawn films: see the table in [references/models.md](references/models.md) for what we measured. If you are a small model or run with little reasoning, that is fine: write the film down second by second first, and let `film review` send you back until its list is short.
- Say it honestly when a request needs more than you can do, and offer the simpler film.

The video services in this plugin (HeyGen, Higgsfield, Dreamina) are optional and cost the user money. Use them only when they ask for generated footage, an avatar or lip sync.
