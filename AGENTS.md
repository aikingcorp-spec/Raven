# For AI agents

Raven makes videos on a small computer, without a GPU or an account. Which part you need:

| You want to                                                 | Read                                              |
| ----------------------------------------------------------- | ------------------------------------------------- |
| start, or find out what is possible and which model to use  | [skills/raven-start](skills/raven-start/SKILL.md) |
| draw a film from an idea, a logo or a picture               | [skills/raven-film](skills/raven-film/SKILL.md)   |
| turn someone talking into a reel, or hear Vietnamese speech | [skills/raven-reel](skills/raven-reel/SKILL.md)   |
| cut, join, caption and mix footage                          | [skills/raven-video](skills/raven-video/SKILL.md) |

Each of the last three begins or ends with a block that installs what it needs. Every command prints JSON on success and one clear sentence on failure, and never overwrites a file.

## Changing Raven itself

- `engine/` Rust, the footage editor. `bash engine/test.sh RAVEN FFMPEG`
- `film/` Node, films and reels. `bash tests/film.sh NEW_DIR`, `bash tests/reel.sh NEW_DIR`
- `paint/` Blood, the pixel loops, compiled to `film/assets/paint.wasm` ([how](paint/README.md)). `node tests/paint.mjs`
- A change to `install.sh` changes its checksum in every `SKILL.md`; `tests/bot.sh` checks that.
- Never commit videos, keys, private footage or brand files of others.
