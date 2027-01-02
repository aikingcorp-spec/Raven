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

**The remake is a first cut, not the film.** It has the rhythm. What it lacks is what you are for:

- Look at the liked video yourself (`film study liked.mp4 report`) and say in one sentence why it works. Keep that, whatever else you change.
- Choose which picture belongs to which shot: `SCORE.shots[i].picture`. The strongest first, the quiet one where the music breathes.
- Write over it in `draw(t)`: the user's own words, large, where a shot is calm. People can stand in front of them: `shoot(g, shot, thing, t, { behind: (g, t) => … })`.
- Give `SCORE.accent` the hue of their brand. Draw what the pictures do not show.
- Too few pictures for so many shots? Ask for more, or write down which shots are missing and what they must show. If the user has their own account for an image or video model, offer to make exactly those, and say what it costs before. Raven itself needs none.

Rhythm and camera moves are free to learn from. Footage, music, logos, texts and recognisable designs of others are not: use the user's own, and do not pass the result off as the original maker's.
