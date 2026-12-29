"""Repository hygiene checks: layout, sensitive/personal path leaks, symlinks, and Markdown links."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import List, Optional, Sequence, Set
from urllib.parse import unquote

from devtool.checks import CheckResult, RepoIndex

ALLOWED_ROOT_ENTRIES: Set[str] = {
    "assets/",
    "cmd/",
    "core/",
    "internal/",
    "packs/",
    "references/",
    "schemas/",
    "tools/",
    "user/",
    ".githooks/",
    ".github/",
    ".dev/",
    "target/",
    ".claude/",
    "node_modules/",
    ".env",
    ".env.example",
    ".gitattributes",
    ".gitignore",
    "assets.go",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "dev.py",
    "go.mod",
    "go.sum",
    "LICENSE",
    "README.md",
    "SECURITY.md",
    "SKILL.md",
}
_ALLOWED_ROOT_LOWER = {item.lower() for item in ALLOWED_ROOT_ENTRIES}

_BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico", ".icns", ".bmp",
    ".ttf", ".ttc", ".otf", ".woff", ".woff2", ".eot",
    ".zip", ".tar", ".gz", ".xz", ".7z", ".pdf",
    ".exe", ".dll", ".so", ".dylib", ".a", ".o", ".obj", ".pyc", ".pyo",
    ".pfx", ".p12",
}

_FORBIDDEN_TRACKED_RE = re.compile(
    r"(^|/)\.env($|\.)|(^|/)\.dev/|(^|/)node_modules/|(^|/)__pycache__/|"
    r"\.(pyc|pfx|p12|pem|key)$|(^|/)\.DS_Store$|(^|/)Thumbs\.db$|^agytheme(\.exe)?$",
    re.IGNORECASE,
)
_ALLOWED_ENV_RE = re.compile(r"(^|/)\.env\.(example|sample|template)$", re.IGNORECASE)

_SAFE_USERS = {
    "user", "username", "yourname", "your-name", "your_name",
    "example", "alice", "bob", "runner", "vscode", "node", "ubuntu", "ci", "test", "dev", "admin",
}

_PERSONAL_PATH_PATTERNS = (
    re.compile(r"/Users/([A-Za-z0-9._-]+)/"),
    re.compile(r"/home/([A-Za-z0-9._-]+)/"),
    re.compile(r"[A-Za-z]:[/\\]Users[/\\]([A-Za-z0-9._-]+)[/\\]"),
)

MAX_TRACKED_FILE_BYTES = 5 * 1024 * 1024

_SAFE_SECRET_PLACEHOLDERS = (
    "your_",
    "your-",
    "example",
    "placeholder",
    "replace",
    "changeme",
    "change_me",
    "dummy",
    "sample",
    "redacted",
    "xxxx",
    "****",
    "<",
    "${",
    "$",
)

_SECRET_PATTERNS = (
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"), "private key block"),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"), "GitHub token"),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"), "GitHub fine-grained token"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "AWS access key ID"),
    (re.compile(r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b"), "API secret key"),
    (re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b"), "Google API key"),
    (re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"), "Slack token"),
    (re.compile(r"\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b"), "Stripe live key"),
    (
        re.compile(
            r"""(?i)\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|db[_-]?password|password)\b\s*[:=]\s*["']([^"'\s]{16,})["']"""
        ),
        "hardcoded credential assignment",
    ),
)


def _is_placeholder_secret(value: str) -> bool:
    low = value.lower().strip()
    if any(token in low for token in _SAFE_SECRET_PLACEHOLDERS):
        return True
    return len(set(low)) <= 3

# Files are deleted through the OS trash only, in shipped code as well as in documented commands.
_PERMANENT_DELETE_RE = re.compile(
    r"\brm\s+-[a-zA-Z]*[rf]|\bRemove-Item\b|\bos\.Remove(All)?\s*\(|\bshutil\.rmtree\s*\("  # guard:allow
)
_DELETE_SCAN = ("cmd/", "internal/", "tools/", "packs/", "references/", "dev.py", "README.md", "SKILL.md", "SECURITY.md")
_DELETE_ALLOWED = ("_test.go", "internal/shared/trash_linux.go")

_FENCE_RE = re.compile(r"^[ \t]*```.*?^[ \t]*```[^\n]*$", re.MULTILINE | re.DOTALL)
_LINK_RE = re.compile(r"\]\(([^)\s]+)\)")
_ROOT_MARKDOWN = ("README.md", "SKILL.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md")


def _machine_path_needles(root: Path) -> List[str]:
    needles: Set[str] = set()
    for raw in (str(root), os.environ.get("USERPROFILE", ""), os.environ.get("HOME", "")):
        cleaned = raw.rstrip("\\/")
        if len(cleaned) < 4:
            continue
        # Avoid matching generic CI paths like /home/runner unless referencing actual checkout root.
        low = cleaned.replace("\\", "/").lower()
        if any(low.endswith(f"/{u}") for u in _SAFE_USERS) and raw != str(root):
            continue
        for variant in (cleaned, cleaned.replace("\\", "/"), cleaned.replace("\\", "\\\\")):
            needles.add(variant.lower())
    return sorted(needles)


def _check_markdown_links(index: RepoIndex, violations: List[str]) -> int:
    md_files: List[Path] = [
        index.root / name for name in _ROOT_MARKDOWN if (index.root / name).is_file()
    ] + index.files_under("references", suffixes=(".md",))

    for md in md_files:
        rel = index.rel(md)
        text = _FENCE_RE.sub("", index.read_text(md))
        for match in _LINK_RE.finditer(text):
            target = match.group(1)
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            path_part = target.split("#", 1)[0]
            if not path_part:
                continue
            resolved = (md.parent / unquote(path_part)).resolve()
            if not resolved.exists():
                violations.append(f"{rel}  [link] missing target: {target}")
    return len(md_files)


def run_repo_check(index: RepoIndex, *, changed_files: Optional[Sequence[str]] = None) -> CheckResult:
    violations: List[str] = []
    all_entries = index.tracked_and_untracked()

    # 1. Root directory whitelist
    bad_roots: Set[str] = set()
    for entry in all_entries:
        root_key = entry.split("/", 1)[0] + "/" if "/" in entry else entry
        if root_key.lower() in _ALLOWED_ROOT_LOWER or root_key in bad_roots:
            continue
        if (index.root / entry).exists():
            bad_roots.add(root_key)
    for entry in sorted(bad_roots):
        violations.append(
            f"{entry}  [root] unexpected root entry (move scratch to .dev/ or update tools/devtool/checks/repo.py)"
        )

    # 2. Forbidden tracked files, >5 MiB tracked blobs, & tracked symlinks
    for rel in index.tracked_files():
        if _FORBIDDEN_TRACKED_RE.search(rel) and not _ALLOWED_ENV_RE.search(rel):
            violations.append(f"{rel}  [forbidden] sensitive, cache, or local dev file must not be tracked")
        tracked_path = index.root / rel
        if tracked_path.is_file():
            size_bytes = tracked_path.stat().st_size
            if size_bytes > MAX_TRACKED_FILE_BYTES:
                size_mb = size_bytes / (1024 * 1024)
                limit_mb = MAX_TRACKED_FILE_BYTES / (1024 * 1024)
                violations.append(
                    f"{rel}  [large-file] tracked file size ({size_mb:.2f} MiB) exceeds {limit_mb:.1f} MiB limit"
                )
    for rel in index.tracked_symlinks():
        violations.append(f"{rel}  [link] tracked symbolic link is forbidden")

    # 3. Personal paths, checkout paths, and secret leaks
    needles = _machine_path_needles(index.root)
    needle_re = re.compile("|".join(re.escape(n) for n in needles), re.IGNORECASE) if needles else None
    scan_candidates = list(changed_files) if changed_files is not None else all_entries

    for rel in scan_candidates:
        path = index.root / rel
        if path.suffix.lower() in _BINARY_EXTS or not path.is_file():
            continue
        text = index.read_text(path)
        if "\x00" in text:
            continue
        for lineno, line in enumerate(text.splitlines(), start=1):
            if "guard:allow" in line:
                continue
            if needle_re and needle_re.search(line):
                violations.append(
                    f"{rel}:{lineno}  [machine-path] contains checkout or host profile absolute path"
                )
                break
            if (
                rel.startswith(_DELETE_SCAN)
                and not rel.endswith(_DELETE_ALLOWED)
                and _PERMANENT_DELETE_RE.search(line)
            ):
                violations.append(f"{rel}:{lineno}  [delete] permanent delete, move to the OS trash instead")
                break
            personal_hit = False
            for pat in _PERSONAL_PATH_PATTERNS:
                m = pat.search(line)
                if m and m.group(1).lower() not in _SAFE_USERS:
                    violations.append(
                        f"{rel}:{lineno}  [personal-path] hardcoded user home path ({m.group(0)})"
                    )
                    personal_hit = True
                    break
            if personal_hit:
                break
            for sec_re, label in _SECRET_PATTERNS:
                m_sec = sec_re.search(line)
                if m_sec:
                    captured = m_sec.group(1) if m_sec.lastindex else m_sec.group(0)
                    if _is_placeholder_secret(captured):
                        continue
                    violations.append(f"{rel}:{lineno}  [secret] potential {label} detected")
                    break

    # 4. Relative Markdown links
    need_links = changed_files is None or any(
        f in _ROOT_MARKDOWN or f.startswith("references/") for f in changed_files
    )
    checked_md = _check_markdown_links(index, violations) if need_links else 0

    ok = len(violations) == 0
    detail = f" ({len(scan_candidates)} files, {checked_md} md)" if need_links else f" ({len(scan_candidates)} files)"
    summary = f"Repo check passed{detail}." if ok else f"Repo check FAILED: {len(violations)} violation(s)."
    return CheckResult("repo", ok, summary, violations)
