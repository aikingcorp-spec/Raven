# Reel example

NASA footage of a scientist becomes a vertical reel. The clips are external; see the [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) before reuse. No endorsement is implied.

```sh
bash prepare.sh
node ../../film/film.mjs reel reel.json out.mp4
node ../../film/film.mjs reel story.json beats.jpg   # one picture of every beat
node ../../film/film.mjs reel story.json story.mp4
```
