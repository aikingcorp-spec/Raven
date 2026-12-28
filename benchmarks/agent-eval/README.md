# Agent benchmark: reference-edit understanding

A deterministic, synthetic, original 6-second, 640×360, 30fps reference. No third-party asset or audio is needed. Run:
```sh
python3 -m pip install Pillow
python3 generate.py
ffmpeg -v error -y -i raven-eval-reference.mp4 -vf 'fps=4,scale=320:-1,tile=4x6' -frames:v 1 raven-eval-contact.png
```
Pillow and a DejaVu font are fixture-only requirements, not runtime dependencies of Raven. The script uses the host's FFmpeg with libx264. Do not redistribute that FFmpeg build as part of Raven without reviewing its license.

For each model and reasoning effort, fix the exact same video, inspection JSON, contact sheet and task. Run in independent workspaces; do not allow the model to see the generator or other attempts. Record actual configured model/effort, elapsed time, output validity and accuracy. A single trial at each effort is a smoke evaluation, not a statistically reliable model leaderboard. Do not infer token cost when usage is unavailable.

Compare against the known synthetic edit: boundary errors in frames, whether a one-frame flash is incorrectly counted as a cut, recognition of the text and distinctive movement, and whether the produced edit plan validates and renders. Score analysis and output separately. A production reproduction benchmark must also measure visual quality of the resulting media and repeat on varied unseen clips.
