import json
import os
import subprocess
from pathlib import Path

import pytest

from app.embeddings import fake_embedding

API_DIR = Path(__file__).resolve().parents[2] / "api"
SAMPLES = ["refund policy", "How long do refunds take?", "আমাদের রিফান্ড নীতি অনুযায়ী পাঁচ কর্মদিবস।", "Café Zürich 2024 — naïve", "😀 emoji only 😀", ""]


def test_python_fake_embedding_matches_the_node_one():
    """The worker (Node) stores vectors and this service (Python) searches them: the fake must be identical."""
    if not (API_DIR / "node_modules").exists():
        pytest.skip("apps/api dependencies are not installed")
    script = (
        "import { fakeEmbedding } from './src/rag/embeddings.ts';"
        f"console.log(JSON.stringify({json.dumps(SAMPLES)}.map(fakeEmbedding)));"
    )
    out = subprocess.run(["npx", "tsx", "-e", script], cwd=API_DIR, capture_output=True, text=True, timeout=120,
        env={**os.environ, "JWT_SECRET": "parity-test-secret-123456", "DATABASE_URL": "postgres://x@localhost/x", "MIGRATION_DATABASE_URL": "postgres://x@localhost/x"})
    assert out.returncode == 0, out.stderr
    node_vectors = json.loads(out.stdout.strip().splitlines()[-1])
    for text, node_vec in zip(SAMPLES, node_vectors):
        py_vec = fake_embedding(text)
        assert max(abs(a - b) for a, b in zip(py_vec, node_vec)) < 1e-9, text
