# director

A generator forgets everything between two requests. `director` keeps the film in numbers instead: a floor plan, where everybody stands and looks, what they wear and hold, where the light is. From that it works out every camera, so most continuity mistakes are found by arithmetic before anything is paid for.

```sh
director check story.json          # free
director board story.json board    # free: layouts, floor plan, animatic, prompts
director cast board --media media.json --budget 1   # character sheets and empty rooms
director draw board --media media.json --budget 2
director film board --media media.json --budget 12
director cut board && raven render board/job.json film.mp4
```

Needs Node 24 and `raven` on `PATH`. The [skill](../skills/raven-director/SKILL.md) explains the story file, and [examples/story](../examples/story/story.json) is a complete one.

## What is certain and what is not

| Certain, because it is calculated                                             | Checked by a model that looks                                      | Up to taste           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------- |
| side of the line between two people, left and right, eyelines, 30 degree rule | number of people, who is left, where a face points, what is behind | story, timing, acting |
| who holds what, clothes, positions carried from shot to shot                  | clothes, props, framing, side of the light                         |                       |
| a camera inside a wall or behind furniture, walking speed, time for a line    |                                                                    |                       |
| length of a clip, cuts inside a clip                                          |                                                                    |                       |

The looking model gets closed questions and never the expected answers. The program compares. A wrong answer becomes one sentence for the next try. This lowers the error rate; it cannot make a generator obey.

## Any provider

`media.json` names who makes what. Keys stay in the environment or in the login of the tool.

```json
{
  "picture": "soul",
  "video": "kling",
  "answers": "look",
  "providers": {
    "soul": {
      "kind": "command",
      "makes": "picture",
      "price": 0.1,
      "pictures": 4,
      "run": [
        "higgsfield",
        "generate",
        "create",
        "nano_banana_2",
        "--prompt",
        "{prompt}",
        "--aspect_ratio",
        "{aspect}",
        ["--image", "{picture}"],
        "--wait"
      ]
    },
    "kling": {
      "kind": "command",
      "makes": "video",
      "price": 1,
      "seconds": [5, 10],
      "run": [
        "higgsfield",
        "generate",
        "create",
        "kling3_0",
        "--prompt",
        "{prompt}",
        ["--start-image", "{first}"],
        "--duration",
        "{seconds}",
        "--wait"
      ]
    },
    "fal": {
      "kind": "ai-sdk",
      "makes": "video",
      "package": "@ai-sdk/fal",
      "model": "MODEL",
      "price_per_second": 0.1,
      "seconds": [4, 15]
    },
    "mcp": { "kind": "hand", "makes": "video" },
    "look": {
      "kind": "command",
      "makes": "answers",
      "price": 0.01,
      "run": ["./look.sh", "{prompt}", ["{picture}"]]
    }
  }
}
```

The prices are examples; put in your own. Vendors rename flags and models, so try one shot with `--shots` first.

- `command` runs any program: a vendor CLI, `curl` in a script, a local model. It fills `{prompt}` `{out}` `{aspect}` `{width}` `{height}` `{seconds}` `{seed}`; a nested list repeats for each `{picture}` and disappears without a `{first}` frame. The program writes `{out}` or prints an https address.
- `ai-sdk` loads any [AI SDK](https://ai-sdk.dev) provider that is installed where you run it (`npm install ai @ai-sdk/fal`): fal, Replicate, Google, Kling, Luma, ByteDance, xAI and others.
- `hand` is for tools only the assistant can reach, such as an MCP server. `director` writes the request, the assistant makes the file and hands it in with `director take`.

Without `answers` the assistant answers with `director ask` and `director answer`.

## Money

Each call is booked in `takes.json` before it is sent. `--budget` is the most for the whole board. A failed call stops its shot, because it may have been paid for. Accepted shots are never made again.
