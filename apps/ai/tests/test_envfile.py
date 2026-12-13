import os

from app.envfile import default_env_path, load_env_file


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


def test_no_env_path_when_code_is_not_inside_a_checkout():
    # the Docker image runs the code from /srv/app: only three parents, so there is no repository .env to look for
    assert default_env_path("/srv/app/envfile.py") is None
    assert default_env_path("/a/b/c/d/app/envfile.py") is not None
