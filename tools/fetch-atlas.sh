#!/usr/bin/env bash
set -euo pipefail

directory="${1:-.cache/atlas-source}"
provider="https://download.openstreetmap.fr/extracts/asia/indonesia"
mkdir -p "$directory"

fetch_extract() {
  local region="$1" attempt
  for attempt in 1 2 3; do
    curl --fail --silent --show-error --location --retry 3 --max-time 120 \
      "$provider/$region.state.txt" -o "$directory/$region.before"
    curl --fail --silent --show-error --location --retry 3 --max-time 600 \
      "$provider/$region-latest.osm.pbf" -o "$directory/$region.download"
    curl --fail --silent --show-error --location --retry 3 --max-time 120 \
      "$provider/$region.state.txt" -o "$directory/$region.after"
    if cmp -s "$directory/$region.before" "$directory/$region.after"; then
      mv "$directory/$region.download" "$directory/$region.osm.pbf"
      mv "$directory/$region.after" "$directory/$region.state.txt"
      rm "$directory/$region.before"
      return
    fi
    echo "The $region extract changed during download (attempt $attempt)." >&2
  done
  echo "Unable to acquire a consistent $region extract." >&2
  return 1
}

for region in banten jakarta west_java; do
  fetch_extract "$region" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do
  wait "$pid"
done
