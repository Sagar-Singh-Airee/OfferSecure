.PHONY: setup dev test lint typecheck seed web web-build

setup:
	python -m pip install -e ".[dev]"

dev:
	uvicorn app.main:app --app-dir backend --reload

test:
	pytest backend/tests

lint:
	ruff check backend

typecheck:
	mypy backend/app

seed:
	python -m scripts.seed

web:
	npm --prefix frontend run dev

web-build:
	npm --prefix frontend run build
