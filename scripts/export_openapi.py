"""Export the FastAPI OpenAPI contract as a reviewed documentation artifact."""

from __future__ import annotations

import json
from pathlib import Path

from app.main import app


def main() -> None:
    """Write a deterministic, formatted OpenAPI snapshot under docs."""
    target = Path("docs/openapi.json")
    target.write_text(json.dumps(app.openapi(), indent=2, sort_keys=True), encoding="utf-8")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
