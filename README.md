# <picture><source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg"><img src="brand/logo-light.svg" alt="Raven" height="56"></picture>

Raven makes finished videos from short text files. It runs on a small machine without a GPU and is built so that an AI assistant can use it.

|                                        |                                                                                                                                                                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[film](film/README.md)**             | Motion graphics drawn from an idea: an empty stage, tools for motion, own music and effects, motion blur. Or quick product films from twelve ready-made scenes.                                                                    |
| **[reel](skills/raven-reel/SKILL.md)** | Talking-head clips to vertical reels, directed phrase by phrase: huge words behind the head, things and cards that act out what is said. Or quick edits with captions, hook, zooms and cutaways in six looks. It hears Vietnamese. |
| **[raven](engine/README.md)**          | Edits real footage from a JSON job, keeps finished parts, reviews drafts and finds cuts in existing videos.                                                                                                                        |
| **[plugin](plugin.json)**              | Four skills that teach a bot these workflows, install the programs on its computer and take a new user to the first video, and sign-in for three recommended video services.                                                       |

```sh
# an empty film with your drawing inside, ready to animate
node film/film.mjs new my-film icon.svg

# a quick product film from the example script
node film/film.mjs make examples/film/script.json moc.mp4

# a reel from someone talking
node film/film.mjs reel examples/reel/reel.json reel.mp4

# an edit of your own clips
raven render job.json out.mp4
```

## Install

On Linux, for the current user, without root:

```sh
bash install.sh        # raven alone
bash install.sh reel   # also reels and speech to words
bash install.sh film   # also product films, which a browser draws
```

The installer uses the Node (24 or later) and the Chrome or Chromium that the computer already has, and downloads only what is missing. Install it on the computer that makes the videos. A server that only runs the app does not need it.

VNBot and other apps that read [Agent Plugins](https://agent-plugins.org) can add the address of this repository as a plugin. The bot then runs the same installer when it first needs it.

By hand: download `raven-linux-amd64.tar.gz` or `raven-linux-arm64.tar.gz` from a release. It contains `raven` and a reduced FFmpeg. Put the folder on `PATH`.

`film` also needs Node 24, and Chrome for product films (the release archive already holds its packages). Chrome Headless Shell is the fastest:

```sh
npm ci --prefix film
npx @puppeteer/browsers install chrome-headless-shell@stable   # prints its path
export PUPPETEER_EXECUTABLE_PATH=/path/it/printed
```

Building from source needs Rust: `cargo build --release --manifest-path engine/Cargo.toml`.

## Small models are enough

The tools look at the work and send it back: `film review` measures where a film stands still, what is too small to read and where nothing happens. With that, Claude Sonnet 5.6 at low reasoning drew four films with an idea of their own, without a template. [What we measured](BENCHMARK.md#how-small-may-the-model-be), including where it did not work, and [which model to use for what](skills/raven-start/references/models.md).

Agents start with [AGENTS.md](AGENTS.md).

## More

[Benchmarks](BENCHMARK.md) list measurements with their conditions. The [HyperFrames bridge](ENGINE.md) is optional.

## License

Raven is licensed under [Apache-2.0](LICENSE). The [enterprise](enterprise/README.md) folder is reserved for future modules whose commercial use needs an agreement. [LICENSING.md](LICENSING.md) lists every part, including the bundled FFmpeg and font.
