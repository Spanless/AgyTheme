"""Core black-box contract tests for AgyTheme's devtool."""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from devtool.checks import RepoIndex
from devtool.checks.repo import MAX_TRACKED_FILE_BYTES, run_repo_check
from devtool.checks.syntax import run_syntax_check
from devtool.checks.version import parse_remote_vtags, run_version_check, validate_master_pr_source
from devtool.commands.ci import classify_run, is_docs_only, touches_packaging_paths
from devtool.commands.package import expected_zip_names, pack_zip, validate_platform_zip
from devtool.commands.release import run_release_command, verify_release_assets
from devtool.commands.themes import (
    build_theme_packages,
    build_theme_release_commands,
    check_themes,
    validate_release_tag,
    validate_theme_zip,
)
from devtool.config import ConfigError, load_config, parse_dotenv
from devtool.context import DevContext, DevError, semver_key, sha256_file, validate_trash_target


def _init_git_repo(root: Path) -> None:
    subprocess.run(["git", "init", "-q"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.name", "CI"], cwd=str(root), check=True)


class ConfigAndSafetyTests(unittest.TestCase):
    def test_env_precedence_workflow_env_routing_and_trash_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            main = tmp_root / "main"
            wt = tmp_root / "wt"
            fake_home = tmp_root / "home"
            cache_root = tmp_root / "cache-root"
            artifact_root = tmp_root / "artifact-root"
            for d in (main, wt, fake_home / ".config" / "span-development-workflow"):
                d.mkdir(parents=True)

            (fake_home / ".config" / "span-development-workflow" / "workflow.env").write_text(
                f"DEVELOP_CACHE_ROOT={cache_root}\nDEVELOP_ARTIFACT_ROOT={artifact_root}\n",
                encoding="utf-8",
            )
            cfg_global = load_config(main, main, environ={}, home=fake_home)
            ctx_cached = DevContext(main, config=cfg_global)
            self.assertEqual(
                ctx_cached.go_bin_dir(),
                (cache_root / "workspaces" / "agy-theme" / "go" / "main" / "bin").resolve(),
            )

            # Checkout .dev/workflow.env and explicit process env override in priority order.
            local_cache = tmp_root / "local-cache"
            (wt / ".dev").mkdir()
            (wt / ".dev" / "workflow.env").write_text(f"DEVELOP_CACHE_ROOT={local_cache}\n", encoding="utf-8")
            (wt / ".env").write_text("AGYTHEME_JOBS=6\n", encoding="utf-8")
            cfg_local = load_config(wt, main, environ={}, home=fake_home)
            self.assertEqual(cfg_local.cache_root, str(local_cache))
            self.assertEqual(cfg_local.jobs, 6)

            cfg_env = load_config(wt, main, environ={"DEVELOP_CACHE_ROOT": "cache-env"}, home=fake_home)
            self.assertEqual(cfg_env.cache_root, "cache-env")

            # Zero-config fallback stays inside .dev/tmp/.
            empty_repo = tmp_root / "empty-repo"
            empty_repo.mkdir()
            ctx_zero = DevContext(
                empty_repo,
                config=load_config(empty_repo, empty_repo, environ={}, home=tmp_root / "empty-home"),
            )
            self.assertEqual(ctx_zero.go_bin_dir(), (empty_repo / ".dev" / "tmp" / "go-bin").resolve())

            bad_env = tmp_root / "bad.env"
            bad_env.write_text("NOT A KEY VALUE\n", encoding="utf-8")
            with self.assertRaises(ConfigError):
                parse_dotenv(bad_env)

        for forbidden in (Path(""), Path.home(), Path(tempfile.gettempdir()), Path(Path.home().resolve().anchor)):
            with self.assertRaises(DevError):
                validate_trash_target(forbidden)


class ClassifyAndReleaseGateTests(unittest.TestCase):
    def test_ci_classification_and_master_source_branch_gate(self) -> None:
        self.assertTrue(is_docs_only(["README.md", "references/customization.md", "assets/studio.png"]))
        self.assertFalse(is_docs_only(["README.md", "assets.go"]))
        self.assertTrue(touches_packaging_paths(["tools/devtool/commands/package.py"]))

        draft = classify_run(
            event="pull_request", ref="refs/pull/1/merge", base_ref="dev",
            draft=True, verify_package=False, tree_already_passed=False,
            changed_files=["cmd/agytheme/main.go"],
        )
        self.assertTrue(draft.skip_lint and draft.skip_tests and not draft.run_package)

        pr_code = classify_run(
            event="pull_request", ref="refs/pull/3/merge", base_ref="dev",
            draft=False, verify_package=False, tree_already_passed=False,
            changed_files=["internal/bundle/palette.go"],
        )
        self.assertFalse(pr_code.skip_tests or pr_code.run_vuln or pr_code.run_package)

        pr_deps = classify_run(
            event="pull_request", ref="refs/pull/4/merge", base_ref="dev",
            draft=False, verify_package=False, tree_already_passed=False,
            changed_files=["go.mod", "go.sum"],
        )
        self.assertTrue(pr_deps.run_vuln)

        master_pr = classify_run(
            event="pull_request", ref="refs/pull/9/merge", base_ref="master",
            draft=False, verify_package=False, tree_already_passed=True,
            changed_files=["assets.go"],
        )
        self.assertTrue(master_pr.skip_tests and master_pr.run_package)

        self.assertEqual(
            validate_master_pr_source({
                "GITHUB_EVENT_NAME": "pull_request", "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "dev", "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                "PR_HEAD_REPO": "Spanless/AgyTheme",
            }),
            [],
        )
        self.assertEqual(
            len(validate_master_pr_source({
                "GITHUB_EVENT_NAME": "pull_request", "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "feat/shortcut", "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                "PR_HEAD_REPO": "Spanless/AgyTheme",
            })),
            1,
        )

    def test_semver_platform_zip_and_repo_checks(self) -> None:
        self.assertLess(semver_key("0.3.2"), semver_key("0.4.0-beta.1"))
        self.assertLess(semver_key("0.4.0-beta.1"), semver_key("0.4.0"))
        parsed = parse_remote_vtags(
            "1111111111111111111111111111111111111111\trefs/tags/v0.3.2\n"
            "2222222222222222222222222222222222222222\trefs/tags/v0.3.2^{}\n"
        )
        self.assertEqual(parsed["v0.3.2"], "2222222222222222222222222222222222222222")
        self.assertEqual(len(expected_zip_names("0.4.0")), 3)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            out_dir = tmp_path / "assets"
            out_dir.mkdir()
            version = "0.4.0"
            sums = []
            for suffix, target_os in (
                ("darwin-universal", "darwin"),
                ("linux-universal", "linux"),
                ("windows-universal", "windows"),
            ):
                stage = tmp_path / f"stage-{target_os}"
                base = stage / "agytheme"
                (base / "bin").mkdir(parents=True)
                (base / "references").mkdir(parents=True)
                (base / "skills" / "agytheme" / "references").mkdir(parents=True)
                (base / "plugin.json").write_text(json.dumps({"name": "agytheme", "version": version}), encoding="utf-8")
                (base / "SKILL.md").write_text("# AgyTheme\n", encoding="utf-8")
                (base / "references" / "troubleshooting.md").write_text("# Ref\n", encoding="utf-8")
                (base / "skills" / "agytheme" / "references" / "troubleshooting.md").write_text("# Ref\n", encoding="utf-8")
                ext = ".exe" if target_os == "windows" else ""
                (base / "bin" / f"agytheme-{target_os}-amd64{ext}").write_bytes(b"bin-amd64")
                (base / "bin" / f"agytheme-{target_os}-arm64{ext}").write_bytes(b"bin-arm64")
                zp = out_dir / f"AgyTheme-{version}-{suffix}.zip"
                pack_zip(stage, zp)
                validate_platform_zip(zp, version, target_os)
                sums.append(f"{sha256_file(zp)}  {zp.name}")
            (out_dir / "SHA256SUMS").write_text("\n".join(sorted(sums)) + "\n", encoding="utf-8")
            self.assertEqual(len(verify_release_assets(out_dir, version)), 4)
            linux_zip_path = out_dir / f"AgyTheme-{version}-linux-universal.zip"
            orig_linux_zip = linux_zip_path.read_bytes()
            linux_zip_path.write_bytes(b"tampered")
            with self.assertRaises(DevError):
                verify_release_assets(out_dir, version)
            linux_zip_path.write_bytes(orig_linux_zip)

            origin_repo = tmp_path / "github.com" / "Spanless" / "AgyTheme.git"
            origin_repo.mkdir(parents=True)
            subprocess.run(["git", "init", "--bare", "-q"], cwd=str(origin_repo), check=True)

            fake_bin = tmp_path / "fake-bin"
            fake_bin.mkdir()
            gh_stub = fake_bin / ("gh.cmd" if sys.platform == "win32" else "gh")
            gh_stub.write_text("@exit /b 0\n" if sys.platform == "win32" else "#!/bin/sh\nexit 0\n", encoding="utf-8")
            if sys.platform != "win32":
                gh_stub.chmod(0o755)
            stub_path_env = f"{fake_bin}{os.pathsep}{os.environ.get('PATH', '')}"

            repo = tmp_path / "repo"
            repo.mkdir()
            _init_git_repo(repo)
            subprocess.run(["git", "remote", "add", "origin", origin_repo.as_posix()], cwd=str(repo), check=True)
            (repo / ".gitignore").write_text(".dev/\n", encoding="utf-8")
            (repo / "assets.go").write_text('package agytheme\nvar Version = "0.4.0"\n', encoding="utf-8")
            subprocess.run(["git", "add", ".gitignore", "assets.go"], cwd=str(repo), check=True)
            subprocess.run(["git", "commit", "-q", "-m", "init"], cwd=str(repo), check=True)

            bad_path = "/" + "Users" + "/" + "realperson99" + "/secret"
            (repo / "README.md").write_text(f"Path: {bad_path}\n", encoding="utf-8")
            subprocess.run(["git", "add", "README.md"], cwd=str(repo), check=True)
            self.assertFalse(run_repo_check(RepoIndex(repo)).ok)

            missing_cl = run_version_check(RepoIndex(repo), check_origin_tags=False)
            self.assertFalse(missing_cl.ok)
            self.assertIn("CHANGELOG.md: file is required", missing_cl.violations)

            with mock.patch.dict(os.environ, {"PATH": stub_path_env}):
                with contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaises(DevError):
                        run_release_command(
                            DevContext(repo),
                            dry_run=False,
                            publish_only=True,
                            assets_dir=out_dir,
                        )

            for invalid_cl in (
                "# Changelog\n\n## [Unreleased]\n### 新增 / Added\n- 待发布功能\n  Pending feature.\n\n## [0.4.0] - 2026-12-14\n### 新增 / Added\n- 新增主题切换\n  Added theme switching.\n",
                "# Changelog\n\n## [0.3.2] - 2026-12-06\n### 新增 / Added\n- 旧版本记录\n  Older entry.\n",
                "# Changelog\n\n## [0.4.0] - 2026-12-14\n### Added\n- 新增主题切换\n  Added theme switching.\n",
                "# Changelog\n\n## [0.4.0] - 2026-12-14\n### 新增 / Added\n- 只有中文没有英文说明\n",
                "# Changelog\n\n## [0.4.0] - 2026-12-14\n### 新增 / Added\n- English only without Chinese text.\n",
                "# Changelog\n\n## [0.4.0] - 2026-12-14\n## What's Changed\n- 新增主题切换\n  Added theme switching.\n",
                "# Changelog\n\n## [0.4.0] - 2026-12-14\n### 新增 / Added\n- 新增主题切换\n  Added theme switching.\n**Full Changelog**: https://github.com/Spanless/AgyTheme/compare/v0.3.2...v0.4.0\n",
            ):
                (repo / "CHANGELOG.md").write_text(invalid_cl, encoding="utf-8")
                self.assertFalse(run_version_check(RepoIndex(repo), check_origin_tags=False).ok)

            valid_cl = (
                "# Changelog / 更新日志\n\n"
                "## [0.4.0] - 2026-12-14\n\n"
                "### 新增 / Added\n\n"
                "- 支持在个人主题目录放入自定义主题包并在 Studio 中实时切换\n"
                "  Added drop-in custom theme support in the user themes folder with live switching in Studio.\n"
            )
            (repo / "CHANGELOG.md").write_text(valid_cl, encoding="utf-8")
            notes_out = tmp_path / "notes-0.4.0.md"
            ok_cl = run_version_check(RepoIndex(repo), notes_out=notes_out, check_origin_tags=False)
            self.assertTrue(ok_cl.ok, ok_cl.violations)
            self.assertIn("### 新增 / Added", notes_out.read_text(encoding="utf-8"))

            dry_stdout = io.StringIO()
            with mock.patch.dict(os.environ, {"PATH": stub_path_env}):
                with contextlib.redirect_stdout(dry_stdout):
                    rc = run_release_command(
                        DevContext(repo),
                        dry_run=True,
                        publish_only=True,
                        assets_dir=out_dir,
                    )
            self.assertEqual(rc, 0)
            self.assertIn("--notes-file", dry_stdout.getvalue())
            self.assertNotIn("--generate-notes", dry_stdout.getvalue())

            (repo / "README.md").write_text("# Clean\n", encoding="utf-8")
            (repo / "assets").mkdir()
            (repo / "assets" / "oversized.jpg").write_bytes(b"\xff\xd8\xff" + b"\x00" * MAX_TRACKED_FILE_BYTES)
            subprocess.run(["git", "add", "README.md", "assets/oversized.jpg"], cwd=str(repo), check=True)
            self.assertFalse(run_repo_check(RepoIndex(repo)).ok)

            (repo / "core" / "studio").mkdir(parents=True)
            (repo / "core" / "studio" / "30-gallery.js").write_text("const dupStudioConst = 1;\n", encoding="utf-8")
            (repo / "core" / "studio" / "35-stats.js").write_text("const dupStudioConst = 2;\n", encoding="utf-8")
            subprocess.run(["git", "add", "core/studio/30-gallery.js", "core/studio/35-stats.js"], cwd=str(repo), check=True)
            self.assertFalse(run_syntax_check(RepoIndex(repo), require_node=True).ok)


class ThemeStorePackagingTests(unittest.TestCase):
    def test_theme_pack_change_gate_selective_packaging_and_non_latest_release_invariant(self) -> None:
        with self.assertRaises(DevError):
            validate_release_tag("themes-catalog; echo pwn")

        palette_doc = json.dumps({
            "version": 2,
            "light": {"base": {"surfaces": {"shell": "#F5F0E6", "background": "#FBF8F2", "card": "#EFE7D8"}, "brand": {"accent": "#8C4210"}}},
            "dark": {"base": {"surfaces": {"shell": "#101828", "background": "#0B1120", "card": "#182235"}, "brand": {"accent": "#E6B845"}}},
        })
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            vg = root / "packs" / "vangogh"
            at = root / "packs" / "atelier"
            vg.mkdir(parents=True)
            at.mkdir(parents=True)
            _init_git_repo(root)

            (vg / "theme.json").write_text(json.dumps({"id": "vangogh", "name": "Van Gogh", "version": "1.0.0", "order": 5}), encoding="utf-8")
            (vg / "palette.json").write_text(palette_doc, encoding="utf-8")
            (at / "theme.json").write_text(json.dumps({"id": "atelier", "name": "Atelier", "version": "1.0.0", "order": 10}), encoding="utf-8")
            (at / "palette.json").write_text(palette_doc, encoding="utf-8")
            (at / "hook.js").write_text("ctx.createLiveScene(ctx, { id: 'atelier' });\n", encoding="utf-8")
            (at / "ignored.txt").write_text("must not enter zip", encoding="utf-8")
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["vangogh", "atelier"],
                    "packages": {"vangogh": "1.0.0", "atelier": "1.0.0"},
                }),
                encoding="utf-8",
            )
            subprocess.run(["git", "add", "packs"], cwd=str(root), check=True)
            subprocess.run(["git", "commit", "-q", "-m", "base themes"], cwd=str(root), check=True)
            base_sha = subprocess.run(
                ["git", "rev-parse", "HEAD"], cwd=str(root), check=True, capture_output=True, text=True
            ).stdout.strip()

            ctx = DevContext(root)

            # Modified pack without SemVer bump or without explicit target in release.json must fail gate.
            (at / "base.css").write_text("/* modified */\n", encoding="utf-8")
            with self.assertRaises(DevError):
                check_themes(ctx, base=base_sha)

            (at / "theme.json").write_text(json.dumps({"id": "atelier", "name": "Atelier", "version": "1.1.0", "order": 10}), encoding="utf-8")
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": [],
                    "packages": {"vangogh": "1.0.0", "atelier": "1.1.0"},
                }),
                encoding="utf-8",
            )
            with self.assertRaises(DevError):
                check_themes(ctx, base=base_sha)

            # Properly bumped & targeted atelier builds only atelier zip while catalog lists both packs.
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["atelier"],
                    "packages": {"vangogh": "1.0.0", "atelier": "1.1.0"},
                }),
                encoding="utf-8",
            )
            rel = check_themes(ctx, base=base_sha)
            self.assertEqual(rel.targets, ("atelier",))

            out_dir = Path(tmp) / "out"
            res = build_theme_packages(ctx, out_dir=out_dir, only_targets=True)
            self.assertEqual([e.id for e in res.entries], ["atelier"])
            validate_theme_zip(res.entries[0].zip_path, "atelier")
            self.assertFalse((out_dir / "theme-vangogh-1.0.0.zip").exists())
            cat = json.loads(res.catalog_path.read_text(encoding="utf-8"))
            self.assertEqual([t["id"] for t in cat["themes"]], ["vangogh", "atelier"])

            # Theme catalog releases must always pin --latest=false so binary /releases/latest is never hijacked.
            for is_init in (True, False):
                cmds = build_theme_release_commands(
                    repo="Spanless/AgyTheme",
                    tag="themes-catalog",
                    head_sha=base_sha,
                    notes_file=out_dir / "NOTES.md",
                    uploaded_zips=[res.entries[0].zip_path],
                    catalog_path=res.catalog_path,
                    sums_path=res.sums_path,
                    stale_zips=["theme-atelier-1.0.0.zip"],
                    is_initial=is_init,
                )
                self.assertTrue(any("--latest=false" in argv for _, argv in cmds))


if __name__ == "__main__":
    unittest.main()
