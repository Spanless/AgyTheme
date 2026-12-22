"""Fast syntax & config checks: Python, JSON, GitHub ruleset/workflow alignment, and JS."""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import List, Optional, Sequence, Set

from devtool.checks import CheckResult, RepoIndex
from devtool.context import run_cmd

STUDIO_BUNDLE_ORDER = (
    "core/studio/mcp-app-sdk.js",
    "core/runtime/23-live-scene-gl.js",
    "core/studio/00-state.js",
    "core/studio/10-scene-engine.js",
    "core/studio/15-theme-sync.js",
    "core/studio/20-dom.js",
    "core/studio/30-gallery.js",
    "core/studio/35-stats.js",
    "core/studio/40-settings.js",
    "core/studio/42-changelog.js",
    "core/studio/50-boot.js",
)

PANE_BUNDLE_ORDER = (
    "core/runtime/45-telemetry-render.js",
    "core/pane/dock-render.js",
    "core/pane/pane.js",
)

_JS_CHECK_SCRIPT = r"""
const fs = require("fs");
const vm = require("vm");
const spec = JSON.parse(process.argv[1]);
const errors = [];

function check(label, code) {
  try {
    new vm.Script(code, { filename: label });
  } catch (err) {
    errors.push(label + ": " + err.message);
  }
}

for (const p of spec.hooks) {
  const src = fs.readFileSync(p, "utf8");
  check(p, "(function(ctx){\n\"use strict\";\n" + src + "\n})");
}
for (const p of spec.standalone) {
  check(p, fs.readFileSync(p, "utf8"));
}
if (spec.runtimeBundle.length > 0) {
  const combined = spec.runtimeBundle.map((p) => fs.readFileSync(p, "utf8")).join("\n");
  check("core/runtime/(combined)", combined);
}
if (spec.studioBundle && spec.studioBundle.length > 0) {
  const combinedStudio = spec.studioBundle.map((p) => fs.readFileSync(p, "utf8")).join("\n");
  check("core/studio/(combined-iife)", "(function () {\n" + combinedStudio + "\n})();");
}
if (spec.paneBundle && spec.paneBundle.length > 0) {
  const combinedPane = spec.paneBundle.map((p) => fs.readFileSync(p, "utf8")).join("\n");
  check("core/pane/(combined-iife)", "(function () {\n" + combinedPane + "\n})();");
}
if (errors.length > 0) {
  process.stderr.write(errors.join("\n") + "\n");
  process.exit(1);
}
"""

_JOB_KEY_RE = re.compile(r"^  ([A-Za-z0-9_-]+):\s*$")
_JOB_NAME_RE = re.compile(r"^    name:\s*(.+?)\s*$")


def _extract_workflow_contexts(ci_yml_text: str) -> Set[str]:
    """Extract static job IDs and explicit job names from .github/workflows/ci.yml."""
    contexts: Set[str] = set()
    in_jobs = False
    for line in ci_yml_text.splitlines():
        if line.startswith("jobs:"):
            in_jobs = True
            continue
        if in_jobs and line and not line[0].isspace():
            break
        if not in_jobs:
            continue
        m_key = _JOB_KEY_RE.match(line)
        if m_key:
            contexts.add(m_key.group(1))
            continue
        m_name = _JOB_NAME_RE.match(line)
        if m_name:
            val = m_name.group(1).strip().strip("'\"")
            if "${{" not in val:
                contexts.add(val)
    return contexts


def run_syntax_check(
    index: RepoIndex,
    *,
    require_node: bool = False,
    changed_files: Optional[Sequence[str]] = None,
) -> CheckResult:
    violations: List[str] = []

    # 1. Python syntax check (in-memory compile: zero __pycache__ artifacts)
    py_files: List[Path] = []
    if (index.root / "dev.py").is_file():
        py_files.append(index.root / "dev.py")
    py_files.extend(index.files_under("tools", suffixes=(".py",)))
    for py_path in py_files:
        rel = index.rel(py_path)
        try:
            compile(index.read_text(py_path), rel, "exec")
        except SyntaxError as exc:
            violations.append(f"{rel}:{exc.lineno or 1}  [python] {exc.msg}")

    # 2. JSON validity across tracked/untracked JSON files
    json_paths = [
        index.root / rel
        for rel in index.tracked_and_untracked()
        if rel.lower().endswith(".json") and (index.root / rel).is_file()
    ]
    for jp in json_paths:
        rel = index.rel(jp)
        try:
            json.loads(index.read_text(jp))
        except json.JSONDecodeError as exc:
            violations.append(f"{rel}:{exc.lineno}  [json] {exc.msg}")

    # 3. GitHub Rulesets <-> workflows required check context alignment
    workflows_dir = index.root / ".github" / "workflows"
    rulesets_dir = index.root / ".github" / "rulesets"
    if workflows_dir.is_dir() and rulesets_dir.is_dir():
        known_contexts: Set[str] = set()
        for wf_path in sorted(workflows_dir.glob("*.yml")):
            known_contexts.update(_extract_workflow_contexts(index.read_text(wf_path)))
        for rs_path in sorted(rulesets_dir.glob("*.json")):
            rel = index.rel(rs_path)
            try:
                data = json.loads(index.read_text(rs_path))
            except json.JSONDecodeError:
                continue
            for rule in data.get("rules", []):
                if rule.get("type") != "required_status_checks":
                    continue
                for check in rule.get("parameters", {}).get("required_status_checks", []):
                    ctx_name = check.get("context", "")
                    if ctx_name and ctx_name not in known_contexts:
                        violations.append(
                            f"{rel}  [ruleset] required check {ctx_name!r} does not match any job in .github/workflows/*.yml"
                        )

    # 4. JS/MJS syntax check (Node vm.Script for bundles/hooks + node --check for tests/*.mjs)
    need_js = changed_files is None or any(
        f.startswith(("core/", "packs/", "tests/")) and f.endswith((".js", ".mjs")) for f in changed_files
    )
    js_checked = 0
    if need_js:
        node = shutil.which("node")
        if not node:
            if require_node:
                violations.append("node  [js] node is required (--require-node) to verify JS syntax")
        else:
            hooks = [index.rel(p) for p in index.files_under("core/themes", suffixes=(".js",)) if p.name == "hook.js"]
            hooks.extend(index.rel(p) for p in index.files_under("packs", suffixes=(".js",)) if p.name == "hook.js")
            runtime_all = index.files_under("core/runtime", suffixes=(".js",))
            standalone: List[str] = []
            runtime_bundle: List[str] = []
            for p in runtime_all:
                rel = index.rel(p)
                if p.name.endswith("-worker.js"):
                    standalone.append(rel)
                else:
                    runtime_bundle.append(rel)
            studio_files = [index.rel(p) for p in index.files_under("core/studio", suffixes=(".js",))]
            pane_files = [index.rel(p) for p in index.files_under("core/pane", suffixes=(".js",))]
            standalone.extend(studio_files)
            standalone.extend(pane_files)
            for sf in studio_files:
                if sf not in STUDIO_BUNDLE_ORDER:
                    violations.append(
                        f"{sf}  [js] core/studio script missing from STUDIO_BUNDLE_ORDER in tools/devtool/checks/syntax.py"
                    )
            for pf in pane_files:
                if pf not in PANE_BUNDLE_ORDER:
                    violations.append(
                        f"{pf}  [js] core/pane script missing from PANE_BUNDLE_ORDER in tools/devtool/checks/syntax.py"
                    )
            studio_bundle = [p for p in STUDIO_BUNDLE_ORDER if (index.root / p).is_file()]
            pane_bundle = [p for p in PANE_BUNDLE_ORDER if (index.root / p).is_file()]
            test_mjs = [index.rel(p) for p in index.files_under("tests", suffixes=(".mjs",)) if p.is_file()]
            spec = {
                "hooks": hooks,
                "standalone": standalone,
                "runtimeBundle": runtime_bundle,
                "studioBundle": studio_bundle,
                "paneBundle": pane_bundle,
            }
            js_checked = len(hooks) + len(standalone) + len(runtime_bundle) + len(test_mjs)
            if hooks or standalone or runtime_bundle or studio_bundle or pane_bundle:
                proc = run_cmd(
                    [node, "-e", _JS_CHECK_SCRIPT, json.dumps(spec)],
                    cwd=index.root,
                    capture=True,
                    check=False,
                )
                if proc.returncode != 0:
                    for line in (proc.stderr or proc.stdout).splitlines():
                        if line.strip():
                            violations.append(f"{line.strip()}  [js]")
            for rel in test_mjs:
                proc = run_cmd(
                    [node, "--check", rel],
                    cwd=index.root,
                    capture=True,
                    check=False,
                )
                if proc.returncode != 0:
                    err_lines = [
                        line.strip()
                        for line in (proc.stderr or proc.stdout).splitlines()
                        if line.strip() and not line.lstrip().startswith("at ") and not line.startswith("Node.js ")
                    ]
                    loc_match = re.search(r":(\d+)$", err_lines[0]) if err_lines else None
                    loc = f"{rel}:{loc_match.group(1)}" if loc_match else rel
                    msg = next(
                        (line for line in err_lines if "Error:" in line),
                        err_lines[0] if err_lines else f"exit {proc.returncode}",
                    )
                    violations.append(f"{loc}: {msg}  [js]")

    ok = len(violations) == 0
    summary = (
        f"Syntax check passed ({len(py_files)} py, {len(json_paths)} json, {js_checked} js)."
        if ok
        else f"Syntax check FAILED: {len(violations)} violation(s)."
    )
    return CheckResult("syntax", ok, summary, violations)
