"""Release, privacy and deletion guards of AgyTheme's devtool. Needs no git, Node, network or credentials."""

from __future__ import annotations

import contextlib
import tempfile
import unittest
from pathlib import Path
from typing import Iterator, List

from devtool.checks import RepoIndex
from devtool.checks.repo import run_repo_check
from devtool.checks.version import validate_master_pr_source
from devtool.commands.ci import classify_run
from devtool.commands.package import expected_zip_names
from devtool.commands.release import verify_release_assets
from devtool.commands.themes import build_theme_catalog, build_theme_release_commands, validate_release_tag
from devtool.context import DevError, semver_key, sha256_file, validate_trash_target


class FolderIndex(RepoIndex):
    """Treats every file in a plain folder as tracked."""

    def tracked_files(self) -> List[str]:
        return sorted(self.rel(p) for p in self.root.rglob("*") if p.is_file())

    def tracked_symlinks(self) -> List[str]:
        return []

    def untracked_files(self) -> List[str]:
        return []


@contextlib.contextmanager
def folder() -> Iterator[Path]:
    with tempfile.TemporaryDirectory() as tmp:
        yield Path(tmp).resolve()


class ReleaseTests(unittest.TestCase):
    def test_assets_must_be_complete_and_match_their_checksums(self) -> None:
        with folder() as out:
            names = expected_zip_names("0.4.0")
            for name in names:
                (out / name).write_bytes(name.encode())
            sums = "".join(f"{sha256_file(out / name)}  {name}\n" for name in names)
            (out / "SHA256SUMS").write_text(sums, encoding="utf-8")
            self.assertEqual(len(verify_release_assets(out, "0.4.0")), len(names) + 1)
            with self.assertRaises(DevError):
                verify_release_assets(out, "0.4.1")
            (out / names[0]).write_bytes(b"changed")
            with self.assertRaises(DevError):
                verify_release_assets(out, "0.4.0")

    def test_theme_release_never_becomes_the_latest_app_release(self) -> None:
        for initial in (True, False):
            steps = build_theme_release_commands(
                repo="owner/repo", tag="themes-catalog", head_sha="0" * 40, notes_file=Path("notes.md"),
                uploaded_zips=[Path("theme.zip")], catalog_path=Path("catalog.json"), sums_path=Path("SHA256SUMS"),
                stale_zips=["old.zip"], is_initial=initial,
            )
            published = [argv for _, argv in steps if "--draft=false" in argv or argv[1:3] == ["release", "edit"]]
            self.assertTrue(published)
            for argv in published:
                self.assertIn("--latest=false", argv)
        with self.assertRaises(DevError):
            validate_release_tag("themes-catalog; echo injected")

    def test_older_clients_keep_the_theme_version_they_can_load(self) -> None:
        def entry(version: str, engine: str = "") -> dict:
            return {"id": "ink", "version": version, **({"minEngine": engine} if engine else {})}

        catalog = build_theme_catalog(
            [entry("1.0.0"), entry("1.1.0"), entry("2.0.0", "0.5.0"), entry("2.1.0", "0.5.0"), entry("3.0.0", "0.6.0")]
        )
        self.assertEqual([e["version"] for e in catalog.themes], ["1.1.0"])
        self.assertEqual({e["version"] for e in catalog.releases}, {"2.1.0", "3.0.0"})

    def test_versions_sort_prereleases_first(self) -> None:
        versions = ["0.3.2", "0.4.0-beta.1", "0.4.0", "0.10.0"]
        self.assertEqual(sorted(reversed(versions), key=semver_key), versions)

    def test_only_dev_reaches_master(self) -> None:
        def problems(head: str, repo: str) -> int:
            return len(validate_master_pr_source({
                "GITHUB_EVENT_NAME": "pull_request", "GITHUB_BASE_REF": "master", "GITHUB_HEAD_REF": head,
                "GITHUB_REPOSITORY": "owner/repo", "PR_HEAD_REPO": repo,
            }))

        self.assertEqual(problems("dev", "owner/repo"), 0)
        self.assertEqual(problems("feat/x", "owner/repo"), 1)
        self.assertEqual(problems("dev", "fork/repo"), 1)

    def test_ci_skips_tests_only_for_docs_and_drafts(self) -> None:
        def plan(files: List[str], base: str = "dev", draft: bool = False):
            return classify_run(
                event="pull_request", ref="refs/pull/1/merge", base_ref=base, draft=draft,
                verify_package=False, tree_already_passed=False, changed_files=files,
            )

        self.assertFalse(plan(["README.md", "internal/bundle/palette.go"]).skip_tests)
        self.assertTrue(plan(["README.md"]).skip_tests)
        self.assertTrue(plan(["assets.go"], draft=True).skip_tests)
        self.assertTrue(plan(["go.sum"]).run_vuln)
        self.assertTrue(plan(["assets.go"], base="master").run_package)


class SafetyTests(unittest.TestCase):
    def test_private_data_and_permanent_deletes_are_reported(self) -> None:
        for name, line, tag in (
            ("README.md", "/Users/" + "realperson99" + "/secret", "[personal-path]"),
            ("assets.go", 'var k = "' + "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1" + '"', "[secret]"),
            (".env", "A=1", "[forbidden]"),
            ("cmd/x.go", "os.Remove" + "All(dir)", "[delete]"),
        ):
            with folder() as root:
                self.assertTrue(run_repo_check(FolderIndex(root)).ok)
                (root / name).parent.mkdir(exist_ok=True)
                (root / name).write_text(line + "\n", encoding="utf-8")
                found = run_repo_check(FolderIndex(root)).violations
                self.assertTrue(any(tag in v for v in found), (name, found))

    def test_protected_folders_cannot_be_trashed(self) -> None:
        home = Path.home()
        for path in (Path(""), Path(home.anchor), home, home.parent, Path(tempfile.gettempdir())):
            with self.assertRaises(DevError):
                validate_trash_target(path)


if __name__ == "__main__":
    unittest.main()
