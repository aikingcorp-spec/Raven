#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$1"
font="$root/examples/interview/fonts/NotoSans-Bold.ttf"
labels=(Business Espresso Interview Dance Running Ocean Montage)
args=()
graph=''
parts=''
for i in {1..7}; do
  a=$((2*i-2))
  b=$((a+1))
  args+=(-threads 1 -i "0${i}A.mp4" -threads 1 -i "0${i}B.mp4")
  for n in "$a" "$b"; do
    graph+="[$n:v]scale=636:560:force_original_aspect_ratio=decrease,pad=640:720:(ow-iw)/2:(oh-ih)/2:color=0x111215,setsar=1[v$n];"
  done
  style="drawtext=fontfile=$font:fontsize=23:fontcolor=white:y=27"
  graph+="[v$a][v$b]hstack,$style:text='0$i    ${labels[i-1]}':x=(w-tw)/2,$style:text=A:x=310,$style:text=B:x=950[vpair$i];"
  graph+="[$a:a]atrim=end_sample=$((i==3?312000:384000)),asetpts=N/SR/TB[a$i];"
  parts+="[vpair$i][a$i]"
done
ffmpeg -v error -y -filter_complex_threads 2 "${args[@]}" -filter_complex "${graph}${parts}concat=n=7:v=1:a=1[v][a]" -map '[v]' -map '[a]' -c:v libx264 -threads 2 -preset veryfast -crf 18 -c:a aac -movflags +faststart reel.mp4
