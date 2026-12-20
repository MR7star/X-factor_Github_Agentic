#!/bin/sh
set -eu

python -m alembic upgrade head

if [ "${EXECUTION_MODE:-}" = "DEMO" ]; then
  python -m backend.seed_demo
  python -m backend.release_policy_init
fi

exec uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
