#!/usr/bin/env bash
# Buttons to break the shop on purpose and to put it back.
# For people (tests, demo). The Commander does not use this file: it must find
# and fix the failure by itself. Details of every failure: docs/chaos.md.
set -euo pipefail

# Work from the project root, wherever the script is called from.
cd "$(dirname "$0")"

usage() {
  cat <<'EOF'
Usage: ./chaos.sh <button>

  slow-payments       #1  every answer of payments waits 10 s
  stop-inventory-db   #2  stop the PostgreSQL of inventory
  bad-release         #3  orders version 1.1 with a bug (about 30% answers 500)
  stop-payments           stop payments completely

  heal                put everything back: databases and payments up,
                      payments restarted, orders back to 1.0
  status              containers, orders version, /health of every service
EOF
}

# Run "docker compose" without a shell variable changing the orders version.
compose() {
  env -u ORDERS_VERSION -u ORDERS_BUG_MODE docker compose "$@"
}

slow_payments() {
  curl -fsS -m 5 -X POST localhost:8000/chaos/slow
  echo
  echo "payments now waits 10 s on every answer. Fix: ./chaos.sh heal"
}

stop_inventory_db() {
  docker stop inventory-db
  echo "inventory-db is stopped. Fix: ./chaos.sh heal"
}

bad_release() {
  # --no-deps: build and restart only orders, not the services it depends on.
  ORDERS_VERSION=1.1 ORDERS_BUG_MODE=1 docker compose up -d --build --no-deps --wait orders
  echo "orders 1.1 (with the bug) is running. Restart does not help. Fix: ./chaos.sh heal"
}

stop_payments() {
  docker stop payments
  echo "payments is stopped. Fix: ./chaos.sh heal"
}

heal() {
  # A restart removes the 10 s delay (it lives only in memory).
  # It also starts payments if it was stopped.
  docker restart payments
  # The integration tests pause loadgen; give the traffic back.
  if [ "$(docker inspect -f '{{.State.Paused}}' loadgen 2>/dev/null)" = "true" ]; then
    docker unpause loadgen
  fi
  # Starts the stopped containers and rolls orders back to 1.0 (the default).
  # --wait: returns only when every service is healthy again.
  compose up -d --wait
  echo "Healed. All services are up, orders is 1.0."
}

health() {
  local name=$1 url=$2 body
  if body=$(curl -sS -m 3 "$url" 2>/dev/null); then
    printf '%-10s %s\n' "$name" "$body"
  else
    printf '%-10s no answer in 3 s\n' "$name"
  fi
}

status() {
  docker compose ps -a --format 'table {{.Name}}\t{{.Image}}\t{{.Status}}'
  echo
  health orders    localhost:3000/health
  health inventory localhost:3001/health
  health payments  localhost:8000/health
}

case "${1:-}" in
  slow-payments)     slow_payments ;;
  stop-inventory-db) stop_inventory_db ;;
  bad-release)       bad_release ;;
  stop-payments)     stop_payments ;;
  heal)              heal ;;
  status)            status ;;
  *)                 usage; exit 1 ;;
esac
