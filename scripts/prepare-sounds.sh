#!/usr/bin/env bash
# Makes the sounds of the game from the takes that the models gave.
#
#   scripts/prepare-sounds.sh TAKES_DIR [SOUND...]
#
# web/src/audio/sounds/sources.json says what is cut from which take, and with
# which model and words each take was made. The takes themselves are not in the
# repository. Needs ffmpeg and jq.
set -euo pipefail

takes=$(realpath "${1:?where are the takes?}")
shift
cd "$(dirname "$0")/../web/src/audio/sounds"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

rate=48000
# Every decoder adds a little silence before an MP3. A loop file begins with
# the end of its round and goes on after it, so that this does no harm.
lead=0.1
# Two ends of a loop are blended over this.
cross=1

run() { ffmpeg -nostdin -v error -y "$@"; }
sum() { awk "BEGIN { printf \"%.6f\", $1 }"; }
of() { jq -r --arg name "$name" "$1" sources.json; }

# The channels are averaged. ffmpeg's own way makes some takes 3 dB too loud.
mono="aformat=channel_layouts=stereo,pan=mono|c0=0.5*c0+0.5*c1,aresample=$rate"
# Few speakers can play anything lower. In a battle it only adds up to a rumble.
mono+=",highpass=f=45,highpass=f=45"

take_file() { find "$takes" -maxdepth 1 -name "$1.*" | head -n 1; }

# LUFS over the loudest 400 ms. In silence ffmpeg may say "nan".
loudness() {
  ffmpeg -nostdin -v error -i "$1" -af "adelay=400,apad=pad_dur=0.4,ebur128=metadata=1,\
ametadata=mode=print:key=lavfi.r128.M:file=-" -f null - |
    awk -F= '/r128.M=-?[0-9]/ { if (!n++ || $2 + 0 > top) top = $2 + 0 }
      END { if (!n) exit 1; print top }'
}

# From the raw cut to the file: as loud as its kind should be, and never clipped.
finish() {
  local loud gain
  loud=$(loudness "$work/raw.wav")
  gain=$(sum "$(of "(.sounds + .loops)[\$name].loud") - $loud")
  run -i "$work/raw.wav" -af "volume=${gain}dB,\
alimiter=limit=0.79:attack=2:release=60:level=disabled:latency=1" \
    -map_metadata -1 -fflags +bitexact -flags:a +bitexact -id3v2_version 0 \
    -c:a libmp3lame -b:a "$1" "$name.mp3"
  printf '%-18s %6.1f dB\n' "$name" "$gain"
}

cut_sound() {
  local take from seconds fade filter
  take=$(of '.sounds[$name].take')
  from=$(of '.sounds[$name].from')
  seconds=$(of '.sounds[$name].seconds')
  filter=$(of '.sounds[$name].filter // "anull"')
  fade=$(of '.sounds[$name].fade // (.sounds[$name].seconds / 3)')
  run -i "$(take_file "$take")" -af "$mono,\
atrim=start=$from:duration=$seconds,asetpts=PTS-STARTPTS,$filter,afade=t=in:d=0.001,\
afade=t=out:st=$(sum "$seconds - $fade"):d=$fade" -c:a pcm_f32le "$work/raw.wav"
  finish 112k
}

# Lays the take over itself, from each of the places given. More of them are a
# denser sound.
cut_loop() {
  local take seconds froms from mix="" n=0 length
  take=$(of '.loops[$name].take')
  seconds=$(of '.loops[$name].seconds')
  length=$(sum "$seconds + $cross")
  run -i "$(take_file "$take")" -af "$mono" -c:a pcm_f32le "$work/take.wav"
  readarray -t froms < <(of '.loops[$name].from[]')
  for from in "${froms[@]}"; do
    mix+="[0:a]atrim=start=$from:duration=$length,asetpts=PTS-STARTPTS[l$n];"
    n=$((n + 1))
  done
  for ((i = 0; i < n; i++)); do mix+="[l$i]"; done
  mix+="amix=inputs=$n:normalize=0,asplit[a][b];"
  # What comes after the round fades out while the round begins.
  mix+="[a]atrim=start=$seconds,asetpts=PTS-STARTPTS[after];"
  mix+="[b]atrim=duration=$length,asetpts=PTS-STARTPTS[round];"
  mix+="[after][round]acrossfade=d=$cross:c1=qsin:c2=qsin,atrim=duration=$seconds"
  run -stream_loop -1 -t 60 -i "$work/take.wav" -filter_complex "$mix" \
    -c:a pcm_f32le "$work/round.wav"
  run -stream_loop 2 -i "$work/round.wav" -af "atrim=start=$(sum "$seconds - $lead"):\
duration=$(sum "$seconds + 2 * $lead"),asetpts=PTS-STARTPTS" -c:a pcm_f32le "$work/raw.wav"
  finish 80k
}

wanted=("$@")
if [ ${#wanted[@]} -eq 0 ]; then
  rm -f -- *.mp3
  readarray -t wanted < <(jq -r '.sounds, .loops | keys_unsorted[]' sources.json)
fi
for name in "${wanted[@]}"; do
  if [ "$(of '.loops | has($name)')" = true ]; then cut_loop; else cut_sound; fi
done
du -bc -- *.mp3 | tail -n 1
