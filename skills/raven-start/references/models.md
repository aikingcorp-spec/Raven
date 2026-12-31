# Which model for what

Measured on 31 December 2026 with Raven 0.8. The question was how small a model may be. Each model got the same skill and the same open request in Vietnamese: a 20 second film about one real bot, with a logo and five or six facts, no template, one attempt, nobody to ask. Low reasoning everywhere.

| Model             | Films | In motion     | Longest still picture | What came out                                                                                                    |
| ----------------- | ----- | ------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Claude Sonnet 5.6 | 4     | 67, 81, 87 %¹ | 2.4 to 4 s            | An own idea every time, told with things that act. Good enough to publish after a look at facts and sound        |
| GPT-6.2 Sol       | 6     | 21 to 79 %    | 3.4 to 6.9 s          | Tidy, well set and correct, but slides: headline, rows, end card. Better with `film review`, still no real story |

¹ The fourth film was made of page elements, which `film review` cannot measure.

"In motion" is the share of the film in which the picture changes visibly. Two films by stronger models with long reasoning reached 83 and 87 %. The films were judged by one person's assistant that knew who made what, so trust the numbers more than the words, and your own eyes most.

So:

- **Drawn films:** Sonnet 5.6 with low reasoning is enough. Go up only when a film matters a lot.
- **Reels, captions, cutting:** any model that can see pictures. The tools carry the design.
- **Sol 6.2 with low reasoning:** reels and editing, or the ready-made scenes of `raven-film` for a plain product explainer. For an own film raise the reasoning.
- **A model that cannot see pictures:** editing by numbers only. Say so to the user.
