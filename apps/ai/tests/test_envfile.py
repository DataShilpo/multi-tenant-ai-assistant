import os

from app.envfile import load_env_file


def test_reads_values_without_overriding_the_environment(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text('# comment\nA_TEST_KEY=one\nB_TEST_KEY="two words"\n\nC_TEST_KEY=from-file\nbroken line\n', encoding="utf-8")
    monkeypatch.setenv("C_TEST_KEY", "already-set")
    for k in ("A_TEST_KEY", "B_TEST_KEY"):
        monkeypatch.delenv(k, raising=False)
    load_env_file(f)
    assert os.environ["A_TEST_KEY"] == "one"
    assert os.environ["B_TEST_KEY"] == "two words"
    assert os.environ["C_TEST_KEY"] == "already-set"
    for k in ("A_TEST_KEY", "B_TEST_KEY"):
        monkeypatch.delenv(k, raising=False)


def test_missing_file_is_fine(tmp_path):
    load_env_file(tmp_path / "nope.env")
