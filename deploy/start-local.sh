#!/usr/bin/env bash
# Start the standalone interview-agent backend service (SQLite + built-in web UI).
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose version >/dev/null

local_env=.env.local
random_secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
if [ ! -e "$local_env" ]; then
  jwt_secret=$(random_secret)
  (
    umask 077
    set -o noclobber
    cat > "$local_env" <<EOF
OPENCODE_GO_API_KEY=
OPENCODE_GO_BASE_URL=https://opencode.ai/inference/go/openai/v1
OPENCODE_GO_MODEL=deepseek-v4.1-flash
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
DEFAULT_LLM_PROVIDER=opencode-go
JWT_SECRET=$jwt_secret
DATABASE_URL=sqlite:///./data/face_agent.db
GRAPH_RETRIEVAL_ENABLED=true
GRAPH_INCLUDE_DRAFTS=false
EOF
  )
fi

export DEEPASK_ENV_FILE="$local_env"
export HTTP_BIND_ADDRESS=127.0.0.1
export HTTP_PORT=${DEEPASK_LOCAL_PORT:-8080}
docker compose --env-file "$local_env" -p deepask-local \
  -f docker-compose.yml -f deploy/docker-compose.local.yml \
  up -d --build --wait --wait-timeout 180
printf '\n模拟面试已启动：http://127.0.0.1:%s\n在右上角「模型设置」填写 API Key 即可开始语音面试。\n' "$HTTP_PORT"
