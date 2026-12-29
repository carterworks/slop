#!/usr/bin/env bash
# Usage: ./render-animation.sh <liquid-glass-midnight|app-icon> [size] [samples]
# Run it in `nix develop .#artwork`. FRAMES=dir reuses frames that are already rendered.
set -euo pipefail
cd "$(dirname "$0")"

name=${1:?Name the animation: liquid-glass-midnight or app-icon}
size=${2:-1080}
samples=${3:-64}
session=podmaker-animation

if [[ -z ${FRAMES:-} ]]; then
  FRAMES=$(mktemp -d)
  ba --session "$session" session.reset >/dev/null
  ba --session "$session" script "$name-animation.js" --root "$PWD" --timeout_ms 7200000 \
    --params "{\"out\":\"$FRAMES\",\"size\":$size,\"samples\":$samples}" >/dev/null
  ba --session "$session" session.shutdown >/dev/null
fi

# The recording, less 2.3 s of the pause between the phrases. These cuts have to match
# TAPE_START, RESUME and CUT in the animation scripts, or the bars and the voice drift apart.
sound="[1:a]highpass=f=100,asplit[a][b];
[a]atrim=14.25:18.2405,asetpts=PTS-STARTPTS,afade=t=in:d=0.08[step];
[b]atrim=start=20.4805,asetpts=PTS-STARTPTS[leap];
[step][leap]acrossfade=d=0.06,afade=t=out:st=7.4:d=0.16,volume=-2dB,aresample=48000,apad[sound]"

ffmpeg -v error -y -framerate 30 -i "$FRAMES/frame_%04d.png" -i apollo-11-one-small-step.wav \
  -filter_complex "[0:v]format=yuv420p[picture];$sound" \
  -map '[picture]' -map '[sound]' -t 8.5 -c:v libx264 -preset slow -crf 16 \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 160k -ac 2 \
  -movflags +faststart "$name.mp4"
echo "Wrote $PWD/$name.mp4"
