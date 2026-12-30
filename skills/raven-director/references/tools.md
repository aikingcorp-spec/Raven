# Tool cards

A card says what one tool can do, as read from its own schema, `--help` or documentation today. Models and limits change every few weeks, so do not copy limits from memory. Any tool works: an MCP server, a CLI, a script with the user's API key, a website the user operates by hand.

| Field                        | Meaning                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `via`                        | How you call it, for yourself: server and tool name, or command. Never a key.                         |
| `ways`                       | Which of these it offers: `text` `first` (first picture) `refs` `edit` `extend` `avatar`              |
| `seconds`                    | `[shortest, longest]` of one clip                                                                     |
| `images`, `videos`, `audios` | How many references of each kind one order takes. Leave out for none.                                 |
| `video_seconds`              | All reference video together                                                                          |
| `multi`                      | `true` when one order can hold several shots with cuts                                                |
| `faces`                      | `false` when it refuses pictures of real people                                                       |
| `sound`                      | `false` when its clips are silent                                                                     |
| `tag`                        | How a prompt names a reference, if not `@Image 1`: `{ "image": "<<<image_{n}>>>" }`                   |
| `cost_per_second`            | In the credits or money of the tool, for the quality you will use. Leave out when you do not know it. |

Several models behind one login are several cards. When a tool has its own agent that plans and edits whole videos, use it only when the user wants that; otherwise ask it for single clips.

## Example: Seedance 2.5

From the [BytePlus documentation](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seedance-2-5) on 2026-12-30. The same model behind another service often has lower limits.

```json
{
  "via": "…",
  "ways": ["text", "first", "refs", "edit", "extend"],
  "seconds": [4, 30],
  "images": 30,
  "videos": 10,
  "audios": 10,
  "video_seconds": 30,
  "multi": true,
  "faces": false
}
```

Its [prompt guide](https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seedance-2-5-prompt-guide) asks for one job for each reference, shot lists in whole seconds and simple grey shapes when a 3D clip sets the camera. `film direct` writes orders that way.

## No tool yet

Ask what the user already pays for before you recommend something. This plugin lists sign-in for three services: HeyGen for presenters, avatars, translation and lip sync; Higgsfield for many models behind one login, trained characters and ad formats; Dreamina for Seedance and Seedream. Drawn, recorded and filmed shots need none of them.
