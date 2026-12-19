#!/usr/bin/env bash
# Runtime benchmark for one API image: boot-to-ready time, idle and peak memory,
# and HTTP throughput under k6. Postgres and Redis run beside the API on a
# private Docker network, so every runtime sees identical dependencies. The API
# container is capped at 2 CPUs / 512 MB to keep runs comparable.
#
# Usage: bench/runtime.sh <image> <label> <migrate command> <server command>
#   bench/runtime.sh caho-api:bun bun 'bun dist/migrate.js' 'bun dist/server.js'
# Results land in bench/results/<label>/.
set -euo pipefail

image=${1:?image tag}
label=${2:?result label}
migrate_cmd=${3:?migrate command}
server_cmd=${4:?server command}
boots=${BOOTS:-5}
vus=${VUS:-64}
duration=${DURATION:-20s}
net=caho-bench
api=caho-bench-api
out="bench/results/${label}"
proxy_secret=$(grep '^FRONTEND_PROXY_SECRET=' bench/bench.env | cut -d= -f2)

now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000'; }

remove_containers() {
  docker rm -f "$api" caho-bench-pg caho-bench-redis >/dev/null 2>&1 || true
}

start_dependencies() {
  docker network create "$net" >/dev/null 2>&1 || true
  docker run -d --name caho-bench-pg --network "$net" \
    -e POSTGRES_USER=caho -e POSTGRES_PASSWORD=caho -e POSTGRES_DB=caho \
    postgres:16 >/dev/null
  docker run -d --name caho-bench-redis --network "$net" redis:7-alpine \
    redis-server --requirepass caho --notify-keyspace-events Ex >/dev/null
  # TCP only answers once the init-time temporary server has restarted.
  until docker exec caho-bench-pg pg_isready -h 127.0.0.1 -U caho >/dev/null 2>&1; do
    sleep 0.5
  done
}

run_migrations() {
  # Word splitting is intended: commands run without a shell (distroless images).
  # shellcheck disable=SC2086
  docker run --rm --network "$net" --env-file bench/bench.env "$image" $migrate_cmd
}

# Container start until /ping answers 200, in ms. Includes Redis/Postgres
# connects and the startup Round sweep, since onReady runs before listen.
boot_once() {
  local started
  started=$(now_ms)
  # shellcheck disable=SC2086
  docker run -d --name "$api" --network "$net" --env-file bench/bench.env \
    --cpus=2 --memory=512m -p 18080:8080 "$image" $server_cmd >/dev/null
  until curl -sf -o /dev/null http://127.0.0.1:18080/ping; do sleep 0.01; done
  echo $(($(now_ms) - started))
}

measure_boots() {
  : >"$out/boot-ms.txt"
  for _ in $(seq "$boots"); do
    boot_once >>"$out/boot-ms.txt"
    docker rm -f "$api" >/dev/null
  done
}

memory_mib() {
  docker stats --no-stream --format '{{.MemUsage}}' "$api" | awk '{print $1}'
}

# Samples memory and CPU every second until killed.
sample_stats() {
  while true; do
    docker stats --no-stream --format '{{.MemUsage}} {{.CPUPerc}}' "$api" | awk '{print $1, $4}'
  done
}

run_k6() {
  local route=$1 run_duration=$2 summary=$3
  docker run --rm --network "$net" -v "$PWD/bench:/bench" grafana/k6:latest run --quiet \
    -e TARGET="http://${api}:8080${route}" -e PROXY_SECRET="$proxy_secret" \
    -e VUS="$vus" -e DURATION="$run_duration" \
    --summary-export "$summary" /bench/http.k6.js >/dev/null
}

load_route() {
  local route=$1 name=$2
  run_k6 "$route" 5s /dev/null # JIT warm-up, discarded
  sample_stats >"$out/${name}-stats.txt" &
  local sampler=$!
  run_k6 "$route" "$duration" "/bench/results/${label}/${name}.json"
  kill "$sampler"
  wait "$sampler" 2>/dev/null || true
}

main() {
  mkdir -p "$out"
  trap remove_containers EXIT
  remove_containers
  start_dependencies
  run_migrations
  measure_boots
  boot_once >/dev/null
  sleep 5
  memory_mib >"$out/idle-memory.txt"
  load_route /ping ping
  load_route /readyz readyz
  bench/summarize.sh "$label"
}

main
