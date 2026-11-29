.PHONY: setup dev dev-api dev-web test lint typecheck seed web web-build docker-up docker-down

# ── First-time setup ──────────────────────────────────────────────────────────
setup:
	python -m pip install -e ".[dev]"
	npm --prefix frontend ci

# ── Development ───────────────────────────────────────────────────────────────
# Start both API and frontend in parallel (requires GNU make or PowerShell).
# The Vite dev server proxies all API calls to localhost:8000 so there is no
# CORS issue and the HttpOnly refresh cookie round-trips correctly.
dev:
	@echo "Starting backend on :8000 and frontend on :5173 ..."
	$(MAKE) -j2 dev-api dev-web

dev-api:
	uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000

dev-web:
	npm --prefix frontend run dev

# ── Quality checks ────────────────────────────────────────────────────────────
test:
	pytest backend/tests -q

test-all:
	pytest backend/tests -q
	npm --prefix frontend test -- --run

lint:
	ruff check backend
	npm --prefix frontend run lint

typecheck:
	mypy backend/app
	npm --prefix frontend run build

# ── Database ──────────────────────────────────────────────────────────────────
seed:
	python -m scripts.seed

# ── Docker ───────────────────────────────────────────────────────────────────
# Copy .env.docker.example → .env.docker and fill secrets before running.
docker-up:
	docker compose up --build

docker-down:
	docker compose down

# ── Legacy aliases ────────────────────────────────────────────────────────────
web: dev-web
web-build:
	npm --prefix frontend run build

