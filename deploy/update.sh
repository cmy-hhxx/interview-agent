#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose build
docker compose run --rm --no-deps backend python scripts/check_graph_release.py
docker compose up -d --wait --wait-timeout 180
curl --fail --silent --show-error --retry 10 --retry-delay 3 \
  --connect-timeout 3 --max-time 5 http://127.0.0.1:8080/api/ready
echo ""
docker compose ps
