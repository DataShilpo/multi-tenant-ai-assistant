import os
from pathlib import Path


def load_env_file(path: Path | None = None) -> None:
    """Reads KEY=VALUE lines from the repository's .env (the same file the Node API uses), without
    overriding variables that are already set. Tiny on purpose: no extra dependency."""
    path = path or Path(__file__).resolve().parents[3] / ".env"
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key.strip(), value)
