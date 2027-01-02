# From a video someone likes

When the user sends a video and says "like this", learn how it is edited and play that with their pictures.

```sh
film learn liked.mp4 score.json                     # seconds; no picture, word or sound of it is kept
film remake score.json my-film a.jpg b.jpg c.jpg    # a film page you can go on editing
film remake score.json my-film *.jpg --music song.mp3   # cut on the beat of their own song
film review my-film/index.html sheet.png
film final my-film/index.html film.mp4 my-film/sound.wav
```

`score.json` says, shot by shot: how long, how it comes in (`cut`, `flash`, `whip`), what the camera does, what enters, leaves or changes and where (`layers`), how bright it is, and where that lies on the beat. Read its `summary` first. It tells you what the video lives from: many short shots on the beat, a camera that never rests, or things that keep entering.

## First find the formula

Rhythm alone is worth little. We put strangers' photos on a perfectly copied rhythm, and the result meant nothing. What people love in a video is its formula, and it can be said without naming anything in the picture:

- **Who acts**, and what happens to them? A video without somebody or something that wants, struggles or changes is a slideshow.
- **How does it speak?** One word on every beat, a sentence that builds, a voice, nothing at all.
- **Where is the turn**, and what hides it or makes it loud?
- **What is the one picture** people remember, and what makes it possible?

For example: "somebody does a dull thing, one small word for each step, faster and faster; their hand covers the lens; behind them stand the words of the answer, as tall as the frame." Look at the video (`film study liked.mp4 report`) until you have such a sentence. Then fill it with the user's own subject, words and character. Write new words: what is said must be true for **this** user, and understood with the sound off.

Now choose the way. If the formula lives from cuts, camera and many pictures, use `film remake` below. If it lives from a character, words or an idea, draw it yourself with `film new`, and take only the beat and the lengths from the score. That is usually the better film.

## Then the rhythm

**The remake is a first cut, not the film.** What it lacks is what you are for:

- Choose which picture belongs to which shot: `SCORE.shots[i].picture`. The strongest first, the quiet one where the music breathes.
- Write over it in `draw(t)`: the user's own words, large, where a shot is calm. Check that accents and tails of letters stay inside the frame: a lost accent is another word. People can stand in front of them: `shoot(g, shot, thing, t, { behind: (g, t) => … })`.
- Give `SCORE.accent` the hue of their brand. Draw what the pictures do not show.
- Too few pictures for so many shots? Ask for more, or write down which shots are missing and what they must show. If the user has their own account for an image or video model, offer to make exactly those, and say what it costs before. Raven itself needs none.

What goes wrong when one follows a video too closely (the makers of [OpenKatana](https://github.com/rk0neki/OpenKatana) needed sixteen versions to write this down, and we met the same):

- Cut on the beat of **your** music, not at the seconds of theirs.
- Put an effect where it says something, not wherever theirs had one. Too much is as wrong as too little.
- Show the decisive moment itself, with everybody in it, not a close-up of somebody after it.
- Keep only the words that land on a beat. Every further word weakens them.
- One accent colour on everything that matters, from the first shot to the last.
- Never blur an interface or small type; blur belongs to the camera's fast moves.
- Use each clip once and at its own speed. Too little footage means a shorter film.

Rhythm and camera moves are free to learn from. Footage, music, logos, texts and recognisable designs of others are not: use the user's own, and do not pass the result off as the original maker's.
