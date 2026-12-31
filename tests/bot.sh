#!/usr/bin/env bash
# Installs the plugin on a bot computer and makes a film there: bash tests/bot.sh RELEASE_DIR NEW_DIR
# RELEASE_DIR holds the three release archives. Needs Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
release=$(realpath "$1")
mkdir "$2"
out=$(realpath "$2")
image=${BOT_IMAGE:-ghcr.io/elie222/rakazo/computer:edge}
sum=$(sha256sum install.sh | cut -d" " -f1)
for skill in $(grep -l raven-install.sh skills/*/SKILL.md); do grep -q "$sum  raven-install.sh" "$skill"; done
version=$(sed -n 's/^version=//p' install.sh)
grep -q "\"version\": \"$version\"" plugin.json
grep -q "^version = \"$version\"" engine/Cargo.toml
(cd "$release" && sha256sum raven-*.tar.gz >SHA256SUMS)

# The real start command, so the desktop runs too.
docker run -d --name bot --cpus 2 --memory 2g --memory-swap 2g --pids-limit 2048 --shm-size 256m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$release:/release:ro" -v "$PWD/install.sh:/install.sh:ro" \
  -e RAVEN_RELEASE_URL=file:///release "$image"
trap 'docker rm -f bot >/dev/null' EXIT
bot() { docker exec -w /home/rakazo bot bash -lc "$1"; }
sleep 5

bot 'bash /install.sh && raven doctor'
# Reels need no browser, and films say so.
bot 'time bash /install.sh reel; du -sh ~/.cache/raven-app; cat ~/.local/bin/film' | tee "$out/install.txt"
if grep -q downloading.*chrome "$out/install.txt"; then exit 1; fi
bot 'cp -r ~/.cache/raven-app/*/film/examples/film work; cd work; film make script.json no.mp4 2>&1 || true' |
  grep 'Films need a browser'
# Films use the browser of the computer.
bot 'time bash /install.sh film; du -sh ~/.cache/raven-app; cat ~/.cache/raven-app/browser' | tee "$out/install.txt"
grep -q '^using /usr/bin/.*chrom' "$out/install.txt"
if grep -q 'downloading.*\(chrome\|node\|raven\)' "$out/install.txt"; then exit 1; fi
# Again, twice at once: nothing to download, nothing broken.
bot 'bash /install.sh film & bash /install.sh film; wait $!' |
  tee "$out/again.txt"
if grep -q downloading "$out/again.txt"; then exit 1; fi

# A browser of the bot is open while the film is drawn, as in real use.
bot 'nohup rakazo-browser about:blank </dev/null >browser.log 2>&1 &'
sleep 8
bot 'grep -h "memory\|Mem" /proc/meminfo | head -1; cat /sys/fs/cgroup/memory.current'
# Runs in the background: a long docker exec would hold the only connection.
film() { # NAME
  bot "cd work && nohup bash -c 'time film make script.json $1.mp4' </dev/null >$1.log 2>&1 & echo \$! >film.pid"
  local most=0 now
  for _ in $(seq 600); do
    now=$(bot "awk '\$1 == \"anon\" { print \$2 }' /sys/fs/cgroup/memory.stat")
    [ "$now" -le "$most" ] || most=$now
    bot 'timeout 2 tail --pid="$(cat film.pid)" -f /dev/null' && break
  done
  bot "cat work/$1.log; grep oom /sys/fs/cgroup/memory.events"
  echo "$1: most memory held by programs: $((most / 1048576)) MB"
}
film film | tee "$out/film.log"
# The same film with the browser Raven brings, to compare time and memory.
bot 'RAVEN_BROWSER=own bash /install.sh film; du -sh ~/.cache/raven-app; cat ~/.cache/raven-app/browser'
film own | tee "$out/own.log"
bot 'raven probe work/own.mp4' | grep '"frames":840'
# An own film on one canvas, without and with a browser.
bot 'film new mine ~/work/la.svg >/dev/null && sed -i "s/data-duration=\"10\"/data-duration=\"4\"/; s/__shutter = \[\]/__shutter = [[1, 3, 6]]/; s/^function draw(t) {}/const c = layer(); film.append(c); const g = c.getContext(\"2d\"); const a = layer((g) => { g.fillStyle = \"#246\"; g.fillRect(0, 0, 1920, 1080); g.fillStyle = \"#fff\"; g.font = \"300px Anton\"; g.fillText(\"HẠT\", 300, 700); }), b = layer((g) => { g.fillStyle = \"#a31\"; g.fillRect(0, 0, 1920, 1080); }); function draw(t) { dots(g, a, b, t \/ 4, (x) => x); }/" mine/index.html
time FILM_CANVAS=only film final mine/index.html alone.mp4; time FILM_CANVAS=off film final mine/index.html chrome.mp4; raven probe alone.mp4' | tee "$out/canvas.txt"
grep -q '"frames":120' "$out/canvas.txt"
# The host has no FFmpeg; the release does.
tar xzf "$release/raven-linux-$([ "$(uname -m)" = x86_64 ] && echo amd64 || echo arm64).tar.gz" -C "$out"
FFMPEG=$out/raven/ffmpeg bash tests/reel.sh "$out/reel" clips
rm -r "$out/raven"
docker cp "$out/reel" bot:/home/rakazo/reel
bot 'time film reel reel/host.json out.mp4 --max-mb 8 && raven probe out.mp4 && ls -l out.mp4' | tee "$out/reel.txt"
docker cp bot:/home/rakazo/out.mp4 "$out/reel.mp4"
# A look on a real speaker, the heaviest thing a reel can ask for.
bash examples/reel/prepare.sh
docker cp examples/reel bot:/home/rakazo/looks
bot 'time film reel looks/look.json look.mp4 --max-mb 9 && raven probe look.mp4 && ls -l look.mp4 && echo "peak bytes:" && cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events' | tee "$out/look.txt"
grep -q 'oom_kill 0' "$out/look.txt"
docker cp bot:/home/rakazo/look.mp4 "$out/look.mp4"
# The same person, directed phrase by phrase.
bot 'time film reel looks/story.json story.mp4 --max-mb 9 && raven probe story.mp4 && echo "peak bytes:" && cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events' | tee "$out/story.txt"
grep -q 'oom_kill 0' "$out/story.txt"
docker cp bot:/home/rakazo/story.mp4 "$out/story.mp4"
# Vietnamese speech to words. A Google FLEURS sentence, CC BY 4.0.
docker cp tests/speech-vi.m4a bot:/home/rakazo/speech.m4a
bot 'time film words speech.m4a words.json' | tee "$out/words.txt"
grep -q 'các nhà khoa học cho biết vụ va chạm đã gây ra vụ nổ rất lớn' "$out/words.txt"
bot 'cd work && raven probe film.mp4 && film fit film.mp4 small.mp4 --max-mb 4 && ls -l *.mp4' | tee "$out/files.txt"
grep -q '"frames":840' "$out/files.txt"
docker cp bot:/home/rakazo/work/film.mp4 "$out/"
docker cp bot:/home/rakazo/work/small.mp4 "$out/"
