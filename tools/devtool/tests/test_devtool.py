"""High-value unit tests for AgyTheme's pure-Python devtool."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from devtool.checks import RepoIndex
from devtool.checks.repo import run_repo_check
from devtool.checks.syntax import _extract_workflow_contexts
from devtool.checks.version import parse_remote_vtags, run_version_check, validate_master_pr_source
from devtool.commands.ci import classify_run, is_docs_only, touches_packaging_paths
from devtool.commands.package import expected_zip_names, pack_zip, validate_platform_zip
from devtool.commands.release import verify_release_assets
from devtool.commands.themes import (
    _inspect_all_packs,
    build_theme_packages,
    build_theme_release_commands,
    check_themes,
    format_theme_release_notes,
    plan_rolling_release,
    validate_release_tag,
    validate_theme_zip,
)
from devtool.config import ConfigError, load_config, parse_dotenv
from devtool.context import DevContext, DevError, semver_key, sha256_file, validate_trash_target


def _init_git_repo(root: Path) -> None:
    subprocess.run(["git", "init", "-q"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=str(root), check=True)
    subprocess.run(["git", "config", "user.name", "CI"], cwd=str(root), check=True)


class ConfigTests(unittest.TestCase):
    def test_zero_config_and_env_precedence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            main = Path(tmp) / "main"
            wt = Path(tmp) / "wt"
            main.mkdir()
            wt.mkdir()
            (main / ".env").write_text("AGYTHEME_JOBS=4\nDEVELOP_CACHE_ROOT=cache-main\n", encoding="utf-8")
            (wt / ".env").write_text("AGYTHEME_JOBS=6\n", encoding="utf-8")

            cfg = load_config(wt, main, environ={"DEVELOP_CACHE_ROOT": "cache-env", "GITHUB_ACTIONS": "true"})
            self.assertEqual(cfg.jobs, 6)
            self.assertEqual(cfg.cache_root, "cache-env")
            self.assertTrue(cfg.in_ci)
            self.assertFalse(cfg.windows_signing_enabled)

    def test_parse_dotenv_rejects_malformed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / ".env"
            bad.write_text("NOT A KEY VALUE\n", encoding="utf-8")
            with self.assertRaises(ConfigError):
                parse_dotenv(bad)


class SafetyTests(unittest.TestCase):
    def test_validate_trash_target_blocks_critical_roots(self) -> None:
        with self.assertRaises(DevError):
            validate_trash_target(Path(""))
        with self.assertRaises(DevError):
            validate_trash_target(Path.home())
        with self.assertRaises(DevError):
            validate_trash_target(Path(tempfile.gettempdir()))
        anchor = Path(Path.home().resolve().anchor)
        with self.assertRaises(DevError):
            validate_trash_target(anchor)


class ClassifyTests(unittest.TestCase):
    def test_draft_pr_skips_everything(self) -> None:
        plan = classify_run(
            event="pull_request",
            ref="refs/pull/1/merge",
            base_ref="dev",
            draft=True,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["cmd/agytheme/main.go"],
        )
        self.assertTrue(plan.skip_lint)
        self.assertTrue(plan.skip_tests)
        self.assertFalse(plan.run_package)

    def test_docs_only_pr_to_dev_skips_go_and_node(self) -> None:
        self.assertTrue(is_docs_only(["README.md", "references/customization.md", "assets/studio.png"]))
        self.assertFalse(is_docs_only(["README.md", "assets.go"]))
        plan = classify_run(
            event="pull_request",
            ref="refs/pull/2/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["README.md", "references/troubleshooting.md"],
        )
        self.assertFalse(plan.skip_lint)
        self.assertTrue(plan.skip_tests)
        self.assertFalse(plan.run_vuln)
        self.assertFalse(plan.run_package)

    def test_feature_pr_to_dev_is_fast_and_only_runs_vuln_when_deps_change(self) -> None:
        plan_code = classify_run(
            event="pull_request",
            ref="refs/pull/3/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["internal/bundle/palette.go"],
        )
        self.assertFalse(plan_code.skip_tests)
        self.assertFalse(plan_code.run_vuln)
        self.assertFalse(plan_code.run_package)

        plan_deps = classify_run(
            event="pull_request",
            ref="refs/pull/4/merge",
            base_ref="dev",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["go.mod", "go.sum"],
        )
        self.assertTrue(plan_deps.run_vuln)
        self.assertFalse(plan_deps.run_package)

    def test_dev_push_and_master_pr_and_master_push(self) -> None:
        self.assertTrue(touches_packaging_paths(["tools/devtool/commands/package.py"]))
        self.assertFalse(touches_packaging_paths(["core/themes/washi/palette.json"]))

        dev_pkg = classify_run(
            event="push",
            ref="refs/heads/dev",
            base_ref="",
            draft=False,
            verify_package=False,
            tree_already_passed=False,
            changed_files=["assets.go"],
        )
        self.assertTrue(dev_pkg.run_package)
        self.assertTrue(dev_pkg.run_vuln)

        master_pr_reused = classify_run(
            event="pull_request",
            ref="refs/pull/9/merge",
            base_ref="master",
            draft=False,
            verify_package=False,
            tree_already_passed=True,
            changed_files=["assets.go"],
        )
        self.assertTrue(master_pr_reused.skip_tests)
        self.assertTrue(master_pr_reused.run_package)

        master_push_reused = classify_run(
            event="push",
            ref="refs/heads/master",
            base_ref="",
            draft=False,
            verify_package=False,
            tree_already_passed=True,
            changed_files=[],
        )
        self.assertTrue(master_push_reused.skip_tests)
        self.assertFalse(master_push_reused.run_package)


class VersionAndPackageTests(unittest.TestCase):
    def test_semver_ordering_and_peeled_tag_parsing(self) -> None:
        self.assertLess(semver_key("0.4.0-beta.1"), semver_key("0.4.0"))
        self.assertLess(semver_key("0.3.2"), semver_key("0.4.0-beta.1"))

        raw = (
            "1111111111111111111111111111111111111111\trefs/tags/v0.3.2\n"
            "2222222222222222222222222222222222222222\trefs/tags/v0.3.2^{}\n"
            "3333333333333333333333333333333333333333\trefs/tags/v0.3.1\n"
        )
        parsed = parse_remote_vtags(raw)
        self.assertEqual(parsed["v0.3.2"], "2222222222222222222222222222222222222222")
        self.assertEqual(parsed["v0.3.1"], "3333333333333333333333333333333333333333")

    def test_master_pr_source_branch_gate(self) -> None:
        self.assertEqual(
            validate_master_pr_source(
                {
                    "GITHUB_EVENT_NAME": "pull_request",
                    "GITHUB_BASE_REF": "master",
                    "GITHUB_HEAD_REF": "dev",
                    "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                    "PR_HEAD_REPO": "Spanless/AgyTheme",
                }
            ),
            [],
        )
        wrong_branch = validate_master_pr_source(
            {
                "GITHUB_EVENT_NAME": "pull_request",
                "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "feat/shortcut",
                "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                "PR_HEAD_REPO": "Spanless/AgyTheme",
            }
        )
        self.assertEqual(len(wrong_branch), 1)
        self.assertIn("must originate from `dev`", wrong_branch[0])

        fork_pr = validate_master_pr_source(
            {
                "GITHUB_EVENT_NAME": "pull_request",
                "GITHUB_BASE_REF": "master",
                "GITHUB_HEAD_REF": "dev",
                "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                "PR_HEAD_REPO": "other/AgyTheme",
            }
        )
        self.assertEqual(len(fork_pr), 1)
        self.assertIn("not fork", fork_pr[0])

        # PRs targeting dev are unrestricted by the master source gate.
        self.assertEqual(
            validate_master_pr_source(
                {
                    "GITHUB_EVENT_NAME": "pull_request",
                    "GITHUB_BASE_REF": "dev",
                    "GITHUB_HEAD_REF": "feat/anything",
                    "GITHUB_REPOSITORY": "Spanless/AgyTheme",
                    "PR_HEAD_REPO": "other/AgyTheme",
                }
            ),
            [],
        )

    def test_expected_zips_have_only_three_platforms_no_all_platforms(self) -> None:
        names = expected_zip_names("0.4.0")
        self.assertEqual(
            names,
            [
                "AgyTheme-0.4.0-darwin-universal.zip",
                "AgyTheme-0.4.0-linux-universal.zip",
                "AgyTheme-0.4.0-windows-universal.zip",
            ],
        )
        self.assertFalse(any("all-platforms" in n for n in names))

    def test_zip_validation_and_release_asset_checksum_verification(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            out_dir = tmp_path / "assets"
            out_dir.mkdir()
            version = "0.4.0"
            sums_lines = []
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
                sums_lines.append(f"{sha256_file(zp)}  {zp.name}")

            (out_dir / "SHA256SUMS").write_text("\n".join(sorted(sums_lines)) + "\n", encoding="utf-8")
            assets = verify_release_assets(out_dir, version)
            self.assertEqual(len(assets), 4)

            # Tampering one zip must fail SHA-256 verification
            (out_dir / f"AgyTheme-{version}-linux-universal.zip").write_bytes(b"tampered")
            with self.assertRaises(DevError):
                verify_release_assets(out_dir, version)

    def test_repo_hygiene_and_workflow_context_extraction(self) -> None:
        contexts = _extract_workflow_contexts(
            "name: CI\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n  version:\n    name: version\n"
        )
        self.assertEqual(contexts, {"ci", "version"})

        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            _init_git_repo(repo)
            (repo / "assets.go").write_text('package agytheme\nvar Version = "0.4.0"\n', encoding="utf-8")
            bad_path = "/" + "Users" + "/" + "realperson99" + "/secret"
            (repo / "README.md").write_text(f"Path: {bad_path}\n", encoding="utf-8")
            subprocess.run(["git", "add", "assets.go", "README.md"], cwd=str(repo), check=True)

            idx = RepoIndex(repo)
            res = run_repo_check(idx)
            self.assertFalse(res.ok)
            self.assertTrue(any("personal-path" in v for v in res.violations))

            ver = run_version_check(idx, check_origin_tags=False)
            self.assertTrue(ver.ok)

    def test_theme_pack_packaging_and_validation(self) -> None:
        with self.assertRaises(DevError):
            validate_release_tag("themes-catalog; echo pwn")

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            pack = root / "packs" / "atelier"
            draft = root / "packs" / "_draft_ignore"
            pack.mkdir(parents=True)
            draft.mkdir(parents=True)
            (draft / "notes.txt").write_text("skipped", encoding="utf-8")

            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["atelier"],
                    "packages": {"atelier": "1.2.0"},
                }),
                encoding="utf-8",
            )
            (pack / "theme.json").write_text(
                json.dumps({"id": "atelier", "name": "Atelier", "subtitle": "Oil", "version": "1.2.0", "order": None}),
                encoding="utf-8",
            )
            (pack / "palette.json").write_text(
                json.dumps({
                    "version": 2,
                    "light": {
                        "base": {
                            "surfaces": {"shell": "#F5F0E6", "background": "#FBF8F2", "popover": "#FFFDF8", "card": "#EFE7D8"},
                            "brand": {"accent": "#8C4210"},
                        },
                        "components": {"surfaces": {"composer": "rgba(255, 253, 248, 0.90)"}},
                    },
                    "dark": {
                        "base": {
                            "surfaces": {"shell": "#101828", "background": "#0B1120", "card": "#182235"},
                            "brand": {"accent": "#E6B845"},
                        },
                    },
                }),
                encoding="utf-8",
            )
            (pack / "hook.js").write_text("ctx.createLiveScene(ctx, { id: 'atelier', fragment: function(){ return ''; } });\n", encoding="utf-8")
            (pack / "preview-dark.webp").write_bytes(b"RIFF\x00\x00\x00\x00WEBP")
            (pack / "ignored.txt").write_text("must not enter zip", encoding="utf-8")

            out_dir = Path(tmp) / "out"
            ctx = DevContext(root)
            check_themes(ctx)
            res = build_theme_packages(ctx, out_dir=out_dir)
            self.assertEqual(len(res.entries), 1)
            entry = res.entries[0]
            self.assertEqual(entry.asset, "theme-atelier-1.2.0.zip")
            validate_theme_zip(entry.zip_path, "atelier")

            catalog = json.loads(res.catalog_path.read_text(encoding="utf-8"))
            self.assertEqual(catalog["schemaVersion"], 1)
            self.assertEqual(catalog["tag"], "themes-catalog")
            meta = catalog["themes"][0]
            self.assertEqual(meta["id"], "atelier")
            self.assertEqual(meta["order"], 100)
            self.assertTrue(meta["hasScene"])
            self.assertEqual(meta["swatches"]["light"][2], "rgba(255, 253, 248, 0.90)")
            self.assertEqual(meta["swatches"]["dark"][2], "#182235")
            self.assertEqual(meta["sha256"], entry.sha256)
            self.assertTrue(meta["previewDark"].startswith("data:image/webp;base64,"))
            self.assertTrue(res.sums_path.is_file())
            self.assertIn("theme-atelier-1.2.0.zip", res.sums_path.read_text(encoding="utf-8"))

            # Missing explicit SemVer version must fail (no silent 1.0.0 fallback)
            (pack / "theme.json").write_text(json.dumps({"id": "atelier", "name": "Atelier"}), encoding="utf-8")
            with self.assertRaises(DevError):
                check_themes(ctx)

            # Built-in theme ID collision must fail
            builtin_dup = root / "packs" / "washi"
            builtin_dup.mkdir()
            (pack / "theme.json").write_text(json.dumps({"id": "atelier", "name": "Atelier", "version": "1.2.0"}), encoding="utf-8")
            (builtin_dup / "theme.json").write_text(json.dumps({"id": "washi", "name": "Washi", "version": "1.0.0"}), encoding="utf-8")
            (builtin_dup / "palette.json").write_text((pack / "palette.json").read_text(encoding="utf-8"), encoding="utf-8")
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["atelier", "washi"],
                    "packages": {"atelier": "1.2.0", "washi": "1.0.0"},
                }),
                encoding="utf-8",
            )
            with self.assertRaises(DevError):
                check_themes(ctx)

    def test_check_themes_git_change_detection_and_selective_packaging(self) -> None:
        palette_doc = json.dumps({
            "version": 2,
            "light": {"base": {"surfaces": {"shell": "#F5F0E6", "background": "#FBF8F2", "card": "#EFE7D8"}, "brand": {"accent": "#8C4210"}}},
            "dark": {"base": {"surfaces": {"shell": "#101828", "background": "#0B1120", "card": "#182235"}, "brand": {"accent": "#E6B845"}}},
        })
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            _init_git_repo(root)

            vg = root / "packs" / "vangogh"
            at = root / "packs" / "atelier"
            vg.mkdir(parents=True)
            at.mkdir(parents=True)
            (vg / "theme.json").write_text(json.dumps({"id": "vangogh", "name": "Van Gogh", "version": "1.0.0", "order": 5}), encoding="utf-8")
            (vg / "palette.json").write_text(palette_doc, encoding="utf-8")
            (vg / "base.css").write_text("/* v1.0.0 */\n", encoding="utf-8")
            (at / "theme.json").write_text(json.dumps({"id": "atelier", "name": "Atelier", "version": "1.0.0", "order": 10}), encoding="utf-8")
            (at / "palette.json").write_text(palette_doc, encoding="utf-8")
            (at / "base.css").write_text("/* v1.0.0 */\n", encoding="utf-8")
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
            _, base_inspected = _inspect_all_packs(ctx, root / "packs")
            live_by_id = {p.id: p.metadata for p in base_inspected}
            live_assets = {p.asset for p in base_inspected} | {"themes-catalog.json", "SHA256SUMS"}

            # 1. Modify atelier without bumping version -> rejected
            (at / "base.css").write_text("/* modified */\n", encoding="utf-8")
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["atelier"],
                    "packages": {"vangogh": "1.0.0", "atelier": "1.0.0"},
                }),
                encoding="utf-8",
            )
            with self.assertRaises(DevError) as cm_unbumped:
                check_themes(ctx, base=base_sha)
            self.assertIn("strictly greater", str(cm_unbumped.exception))

            # 2. Bump atelier version, but omit atelier from release.json targets -> rejected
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
            with self.assertRaises(DevError) as cm_untargeted:
                check_themes(ctx, base=base_sha)
            self.assertIn("targets", str(cm_untargeted.exception))

            # 3. Keep unchanged vangogh in targets without bumping vangogh -> rejected unless allow_same_version
            (root / "packs" / "release.json").write_text(
                json.dumps({
                    "schemaVersion": 1,
                    "tag": "themes-catalog",
                    "targets": ["vangogh", "atelier"],
                    "packages": {"vangogh": "1.0.0", "atelier": "1.1.0"},
                }),
                encoding="utf-8",
            )
            with self.assertRaises(DevError):
                check_themes(ctx, base=base_sha)
            check_themes(ctx, base=base_sha, allow_same_version=True)

            # 4. Bumped + explicitly targeted atelier only -> passes check_themes & selective packaging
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

            out_targets = Path(tmp) / "out-targets"
            res_targets = build_theme_packages(ctx, out_dir=out_targets, only_targets=True)
            self.assertEqual([e.id for e in res_targets.entries], ["atelier"])
            self.assertTrue((out_targets / "theme-atelier-1.1.0.zip").is_file())
            self.assertFalse((out_targets / "theme-vangogh-1.0.0.zip").exists())
            cat = json.loads(res_targets.catalog_path.read_text(encoding="utf-8"))
            self.assertEqual(cat["commit"], base_sha)
            self.assertEqual([t["id"] for t in cat["themes"]], ["vangogh", "atelier"])

            out_explicit = Path(tmp) / "out-explicit"
            res_explicit = build_theme_packages(ctx, out_dir=out_explicit, packs=("vangogh",))
            self.assertEqual([e.id for e in res_explicit.entries], ["vangogh"])

            # 5. Rolling release planner uploads only atelier, preserves vangogh, and prunes old atelier zip
            _, next_inspected = _inspect_all_packs(ctx, root / "packs")
            to_upload, final_themes, stale = plan_rolling_release(
                next_inspected,
                {"atelier"},
                (live_assets, live_by_id),
            )
            self.assertEqual([p.id for p in to_upload], ["atelier"])
            self.assertEqual([t["version"] for t in final_themes], ["1.0.0", "1.1.0"])
            self.assertEqual(stale, ["theme-atelier-1.0.0.zip"])

            # 6. Release notes table & atomic command ordering (draft->publish initial, zip->catalog->edit->prune rolling)
            notes_md = format_theme_release_notes(final_themes)
            self.assertIn("| Theme | ID | Version | Package | Size | SHA-256 |", notes_md)
            self.assertIn("AgyTheme Studio → 主题 → 官方扩展主题", notes_md)
            self.assertIn("`/releases/latest`", notes_md)
            self.assertIn("`theme-vangogh-1.0.0.zip`", notes_md)
            self.assertIn("`theme-atelier-1.1.0.zip`", notes_md)

            notes_path = out_targets / "RELEASE_NOTES.md"
            init_cmds = build_theme_release_commands(
                repo="Spanless/AgyTheme",
                tag="themes-catalog",
                head_sha=base_sha,
                notes_file=notes_path,
                uploaded_zips=[out_targets / "theme-atelier-1.1.0.zip"],
                catalog_path=res_targets.catalog_path,
                sums_path=res_targets.sums_path,
                stale_zips=[],
                is_initial=True,
            )
            self.assertEqual(len(init_cmds), 2)
            self.assertEqual(init_cmds[0][1][:4], ["gh", "release", "create", "themes-catalog"])
            self.assertIn("--draft", init_cmds[0][1])
            self.assertEqual(init_cmds[1][1][:4], ["gh", "release", "edit", "themes-catalog"])
            self.assertIn("--draft=false", init_cmds[1][1])
            self.assertIn("--latest=false", init_cmds[1][1])

            roll_cmds = build_theme_release_commands(
                repo="Spanless/AgyTheme",
                tag="themes-catalog",
                head_sha=base_sha,
                notes_file=notes_path,
                uploaded_zips=[out_targets / "theme-atelier-1.1.0.zip"],
                catalog_path=res_targets.catalog_path,
                sums_path=res_targets.sums_path,
                stale_zips=stale,
                is_initial=False,
            )
            self.assertEqual(len(roll_cmds), 4)
            self.assertIn(str(out_targets / "theme-atelier-1.1.0.zip"), roll_cmds[0][1])
            self.assertNotIn(str(res_targets.catalog_path), roll_cmds[0][1])
            self.assertIn(str(res_targets.catalog_path), roll_cmds[1][1])
            self.assertIn(str(res_targets.sums_path), roll_cmds[1][1])
            self.assertEqual(roll_cmds[2][1][:4], ["gh", "release", "edit", "themes-catalog"])
            self.assertIn("--latest=false", roll_cmds[2][1])
            self.assertEqual(roll_cmds[3][1][:5], ["gh", "release", "delete-asset", "themes-catalog", "theme-atelier-1.0.0.zip"])


if __name__ == "__main__":
    unittest.main()
