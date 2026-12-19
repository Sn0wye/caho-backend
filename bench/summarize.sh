#!/usr/bin/env bash
# Prints one JSON summary for a bench/runtime.sh run.
# Usage: bench/summarize.sh <label>   (reads bench/results/<label>/)
set -euo pipefail

dir="bench/results/${1:?result label}"

median() { sort -n | awk '{a[NR]=$1} END {print (NR % 2) ? a[(NR+1)/2] : (a[NR/2] + a[NR/2+1]) / 2}'; }

# docker stats prints MiB/GiB/kB; normalise to MiB and keep the peak.
peak_mib() {
  awk '{v=$1; u=v; gsub(/[0-9.]/, "", u); gsub(/[A-Za-z]/, "", v);
        if (u=="GiB") v*=1024; else if (u=="kB"||u=="KiB") v/=1024;
        if (v>m) m=v} END {printf "%.1f", m}' "$1"
}

mean_cpu() { awk '{gsub(/%/, "", $2); s+=$2; n++} END {printf "%.0f", s/n}' "$1"; }

route_json() {
  local name=$1
  jq -c --arg peak "$(peak_mib "$dir/${name}-stats.txt")" \
    --arg cpu "$(mean_cpu "$dir/${name}-stats.txt")" \
    '{rps: (.metrics.http_reqs.rate | floor),
      p50_ms: (.metrics.http_req_duration["p(50)"] * 100 | round / 100),
      p99_ms: (.metrics.http_req_duration["p(99)"] * 100 | round / 100),
      failed: .metrics.checks.fails,
      peak_mib: ($peak | tonumber), mean_cpu_pct: ($cpu | tonumber),
      # Throughput per busy core: steadier than raw rps when the load
      # generator shares the Docker VM with the API.
      rps_per_core: (.metrics.http_reqs.rate / (($cpu | tonumber) / 100) | floor)}' \
    "$dir/${name}.json"
}

jq -n --arg label "$1" \
  --arg boot "$(median <"$dir/boot-ms.txt")" \
  --arg idle "$(sed 's/MiB//' "$dir/idle-memory.txt")" \
  --argjson ping "$(route_json ping)" \
  --argjson readyz "$(route_json readyz)" \
  '{label: $label, boot_ms_median: ($boot | tonumber), idle_mib: ($idle | tonumber),
    ping: $ping, readyz: $readyz}' | tee "$dir/summary.json"
