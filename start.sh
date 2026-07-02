#!/usr/bin/env bash
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"

# Copy .env if missing
if [ ! -f "$ROOT/backend/.env" ]; then
  cp "$ROOT/.env.example" "$ROOT/backend/.env"
  echo "[WARN] Copied .env.example → backend/.env — fill in your API keys!"
fi

echo "==> Starting backend..."
cd "$ROOT/backend"
pip install -r requirements.txt -q
python main.py &
BACKEND_PID=$!

echo "==> Starting frontend..."
cd "$ROOT/frontend"
npm install --silent
npm run dev &
FRONTEND_PID=$!

echo ""
echo "============================================================"
echo "  Backend:  http://localhost:8080"
echo "  Frontend: http://localhost:5173"
echo "  API Docs: http://localhost:8080/docs"
echo "============================================================"
echo "Press Ctrl+C to stop all services"

trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null" EXIT
wait
