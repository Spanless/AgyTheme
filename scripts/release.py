#!/usr/bin/env python3
"""Cross-platform release builder, packager, and GitHub publisher for AgyTheme."""

from __future__ import annotations

import argparse
import base64
import ctypes
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import zipfile
from datetime import datetime
from pathlib import Path

TARGETS = [
    ("darwin", "amd64"),
    ("darwin", "arm64"),
    ("linux", "amd64"),
    ("linux", "arm64"),
    ("windows", "amd64"),
    ("windows", "arm64"),
]
MODULE = "github.com/Spanless/AgyTheme"
EXPECTED_REPO = "Spanless/AgyTheme"
SLUG = "agy-theme"
PRODUCT = "AgyTheme"
SEMVER_RE = re.compile(r"^v([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([0-9A-Za-z.-]+))?$")
ASSETS_VER_RE = re.compile(r'^var Version = "([^"]+)"$', re.MULTILINE)


def fail(msg: str) -> None:
    print(f"[release] {msg}", file=sys.stderr)
    raise SystemExit(1)


def run(
    cmd: list[str],
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    capture: bool = False,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        check=check,
    )


def retry(max_attempts: int, delay_sec: float, fn) -> bool:
    for attempt in range(1, max_attempts + 1):
        try:
            fn()
            return True
        except Exception:
            if attempt >= max_attempts:
                return False
            print(f"[release] attempt {attempt}/{max_attempts} failed; retrying in {delay_sec}s...", file=sys.stderr)
            time.sleep(delay_sec)
    return False


def env_value(repo_root: Path, key: str) -> str:
    if os.environ.get(key):
        return os.environ[key]
    env_file = repo_root / ".env"
    if not env_file.is_file():
        return ""
    val = ""
    prefix = f"{key}="
    for raw_line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip("\r")
        if line.startswith(prefix):
            val = line[len(prefix) :]
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
        val = val[1:-1]
    return val


def same_path(a: Path, b: Path) -> bool:
    sa, sb = os.path.normpath(str(a)), os.path.normpath(str(b))
    if sys.platform == "win32":
        return sa.lower() == sb.lower()
    return sa == sb


def validate_trash_target(path: Path) -> Path:
    raw = str(path).strip()
    if not raw:
        fail("refusing to trash empty path")
    abs_p = Path(os.path.abspath(raw))
    if abs_p.parent == abs_p:
        fail(f"refusing to trash root path: {abs_p}")
    home = Path.home().resolve()
    if same_path(abs_p, home):
        fail(f"refusing to trash home directory: {abs_p}")
    if home.parent != home and same_path(abs_p, home.parent):
        fail(f"refusing to trash users directory: {abs_p}")
    tmp_root = Path(tempfile.gettempdir()).resolve()
    if same_path(abs_p, tmp_root):
        fail(f"refusing to trash system temp directory: {abs_p}")
    return abs_p


def move_to_trash(path: Path | None) -> None:
    """Move an existing file or directory to the OS Recycle Bin / Trash (never permanent delete)."""
    if path is None:
        return
    abs_p = validate_trash_target(path)
    if not os.path.lexists(abs_p):
        return

    if sys.platform == "win32":
        from ctypes import wintypes

        class SHFILEOPSTRUCTW(ctypes.Structure):
            _fields_ = [
                ("hwnd", wintypes.HWND),
                ("wFunc", wintypes.UINT),
                ("pFrom", ctypes.POINTER(ctypes.c_wchar)),
                ("pTo", ctypes.POINTER(ctypes.c_wchar)),
                ("fFlags", wintypes.WORD),
                ("fAnyOperationsAborted", wintypes.BOOL),
                ("hNameMappings", wintypes.LPVOID),
                ("lpszProgressTitle", wintypes.LPCWSTR),
            ]

        cleaned = str(abs_p).removeprefix("\\\\?\\")
        buf = ctypes.create_unicode_buffer(cleaned + "\0")
        op = SHFILEOPSTRUCTW()
        op.wFunc = 0x0003  # FO_DELETE
        op.pFrom = ctypes.cast(buf, ctypes.POINTER(ctypes.c_wchar))
        op.fFlags = 0x0040 | 0x0010 | 0x0400 | 0x0004  # ALLOWUNDO | NOCONFIRMATION | NOERRORUI | SILENT
        sh_file_op = ctypes.windll.shell32.SHFileOperationW
        sh_file_op.argtypes = [ctypes.POINTER(SHFILEOPSTRUCTW)]
        sh_file_op.restype = ctypes.c_int
        res = sh_file_op(ctypes.byref(op))
        if res != 0 or op.fAnyOperationsAborted:
            fail(f"SHFileOperationW move to Recycle Bin failed for {abs_p} (code {res:#x})")
        return

    if sys.platform == "darwin":
        if Path("/usr/bin/trash").is_file():
            run(["/usr/bin/trash", str(abs_p)])
            return
        run(
            [
                "/usr/bin/osascript",
                "-e",
                "on run a",
                "-e",
                'tell application "Finder" to delete POSIX file (item 1 of a)',
                "-e",
                "end run",
                str(abs_p),
            ]
        )
        return

    if shutil.which("gio"):
        res = run(["gio", "trash", str(abs_p)], capture=True, check=False)
        if res.returncode == 0 or not os.path.lexists(abs_p):
            return
    if shutil.which("trash-put"):
        res = run(["trash-put", str(abs_p)], capture=True, check=False)
        if res.returncode == 0 or not os.path.lexists(abs_p):
            return

    # Pure-Python FreeDesktop.org Trash v1.0 fallback for headless Linux.
    data_home = Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share"))
    files_dir = data_home / "Trash" / "files"
    info_dir = data_home / "Trash" / "info"
    files_dir.mkdir(parents=True, exist_ok=True)
    info_dir.mkdir(parents=True, exist_ok=True)
    encoded = "/".join(urllib.parse.quote(part, safe="") for part in str(abs_p).split("/"))
    stamp = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    for idx in range(10000):
        name = abs_p.name if idx == 0 else f"{abs_p.name}.{idx}"
        info_path = info_dir / f"{name}.trashinfo"
        try:
            fd = os.open(str(info_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(f"[Trash Info]\nPath={encoded}\nDeletionDate={stamp}\n")
        shutil.move(str(abs_p), str(files_dir / name))
        return
    fail(f"exhausted trash filename slots for {abs_p}")


def semver_key(ver: str) -> tuple:
    m = SEMVER_RE.match("v" + ver.lstrip("v"))
    if not m:
        fail(f"invalid semver: {ver}")
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
    pre = m.group(4)
    if pre is None:
        return (major, minor, patch, 1, ())
    parts = tuple((0, int(p)) if p.isdigit() else (1, p) for p in pre.split("."))
    return (major, minor, patch, 0, parts)


def latest_semver_tag(repo_root: Path) -> str:
    tags = run(["git", "tag", "-l", "v*"], cwd=repo_root, capture=True).stdout.splitlines()
    valid = [t.strip() for t in tags if SEMVER_RE.match(t.strip())]
    if not valid:
        return ""
    return max(valid, key=lambda t: semver_key(t[1:]))


def check_git_clean(repo_root: Path) -> None:
    git_dir = Path(run(["git", "rev-parse", "--git-dir"], cwd=repo_root, capture=True).stdout.strip())
    if not git_dir.is_absolute():
        git_dir = repo_root / git_dir
    for marker in ("MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"):
        if (git_dir / marker).exists():
            fail(f"git operation in progress ({marker}); finish or abort it before releasing")
    dirty = run(["git", "status", "--porcelain", "--untracked-files=all"], cwd=repo_root, capture=True).stdout.strip()
    if dirty:
        print(dirty, file=sys.stderr)
        fail("working tree is not clean; commit or remove all changes and untracked files before releasing")
    tracked = run(["git", "ls-files"], cwd=repo_root, capture=True).stdout.splitlines()
    secret_re = re.compile(r"(^|/)\.env($|\.)|(^|/)\.dev/|\.(pfx|p12|pem|key)$")
    example_re = re.compile(r"(^|/)\.env\.(example|sample|template)$")
    bad = [f for f in tracked if secret_re.search(f) and not example_re.search(f)]
    if bad:
        print("\n".join(bad), file=sys.stderr)
        fail("refusing to release while sensitive or local dev files are tracked by git")


def read_assets_version(text: str) -> str:
    m = ASSETS_VER_RE.search(text)
    return m.group(1) if m else ""


def check_version_progression(repo_root: Path, tag: str, version: str) -> None:
    latest = latest_semver_tag(repo_root)
    if not latest:
        print(f"[release] initial release detected ({tag})")
        return
    latest_ver = latest[1:]
    if semver_key(version) <= semver_key(latest_ver):
        fail(f"version {version} must be strictly greater than latest released tag {latest} (bump version first)")
    count = int(run(["git", "rev-list", "--count", f"{latest}..HEAD"], cwd=repo_root, capture=True).stdout.strip())
    if count <= 0:
        fail(f"HEAD has no new commits since {latest}; refusing to publish an identical release")
    prev_raw = run(["git", "show", f"{latest}:assets.go"], cwd=repo_root, capture=True, check=False).stdout
    if read_assets_version(prev_raw) == version:
        fail(f"version {version} was not updated compared to {latest}")
    print(f"[release] version progression ok: {latest} -> {tag} ({count} commits)")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pack_zip(src_dir: Path, zip_path: Path) -> list[str]:
    entries: list[str] = []
    files = sorted(p for p in src_dir.rglob("*") if p.is_file() and p.name != ".DS_Store")
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in files:
            arcname = file_path.relative_to(src_dir).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3  # Unix permissions preserved across OSes
            mode = 0o755 if arcname.startswith("agytheme/bin/") else 0o644
            info.external_attr = (mode & 0xFFFF) << 16
            zf.writestr(info, file_path.read_bytes())
            entries.append(arcname)
    return entries


def sign_windows_binaries(
    bins_dir: Path, pfx_b64: str, pfx_pass: str, ts_url: str, cleanup_paths: list[Path]
) -> None:
    sign_tmp = Path(tempfile.mkdtemp(prefix="agytheme-sign-"))
    cleanup_paths.append(sign_tmp)
    try:
        try:
            pfx_bytes = base64.b64decode(pfx_b64, validate=True)
        except Exception:
            fail("WINDOWS_SIGN_PFX_BASE64 is not valid base64")
        pfx_path = sign_tmp / "sign.pfx"
        pass_path = sign_tmp / "pass"
        cert_path = sign_tmp / "cert.pem"
        pfx_path.write_bytes(pfx_bytes)
        pass_path.write_text(pfx_pass, encoding="utf-8")
        if sys.platform != "win32":
            os.chmod(sign_tmp, 0o700)
            os.chmod(pfx_path, 0o600)
            os.chmod(pass_path, 0o600)

        p12 = run(
            ["openssl", "pkcs12", "-in", str(pfx_path), "-passin", f"file:{pass_path}", "-nokeys", "-clcerts"],
            capture=True,
            check=False,
        )
        if p12.returncode != 0:
            fail("cannot open the PFX in .env (wrong WINDOWS_SIGN_PFX_PASSWORD?)")
        x509 = subprocess.run(
            ["openssl", "x509"],
            input=p12.stdout,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )
        if x509.returncode != 0:
            fail("cannot extract signing certificate from PFX")
        cert_path.write_text(x509.stdout, encoding="utf-8")
        subj = run(["openssl", "x509", "-in", str(cert_path), "-noout", "-subject"], capture=True).stdout.strip()
        print(f"[release] signing Windows binaries as {subj.removeprefix('subject=')}")

        for exe in sorted(bins_dir.glob("agytheme-windows-*.exe")):
            signed = Path(str(exe) + ".signed")

            def sign_one() -> None:
                move_to_trash(signed)
                run(
                    [
                        "osslsigncode",
                        "sign",
                        "-pkcs12",
                        str(pfx_path),
                        "-readpass",
                        str(pass_path),
                        "-h",
                        "sha256",
                        "-n",
                        "AgyTheme",
                        "-i",
                        f"https://{MODULE}",
                        "-ts",
                        ts_url,
                        "-in",
                        str(exe),
                        "-out",
                        str(signed),
                    ],
                    capture=True,
                )

            if not retry(3, 2, sign_one):
                fail(f"signing {exe} failed")
            os.replace(signed, exe)
            v1 = run(["osslsigncode", "verify", "-in", str(exe)], capture=True, check=False)
            if v1.returncode != 0:
                v2 = run(["osslsigncode", "verify", "-in", str(exe), "-CAfile", str(cert_path)], capture=True, check=False)
                if v2.returncode != 0:
                    fail(f"signature check failed for {exe}")
            print(f"  signed {exe.name}")
    finally:
        for secret in (sign_tmp / "sign.pfx", sign_tmp / "pass"):
            if secret.is_file():
                secret.write_bytes(b"")
        move_to_trash(sign_tmp)
        if sign_tmp in cleanup_paths:
            cleanup_paths.remove(sign_tmp)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build, verify, package, and publish AgyTheme releases.")
    parser.add_argument("tag", help="Release tag in SemVer format, e.g. v0.3.3")
    parser.add_argument("--dry-run", action="store_true", help="Build and package locally without tagging or uploading")
    parser.add_argument("--skip-tests", action="store_true", help="Skip go vet/test (only allowed with --dry-run)")
    parser.add_argument("--allow-dirty", action="store_true", help="Allow dirty git tree (only allowed with --dry-run)")
    args = parser.parse_args()

    tag: str = args.tag
    if not SEMVER_RE.match(tag):
        fail(f"tag must look like v1.2.3 (got {tag})")
    version = tag[1:]

    if not args.dry_run:
        if args.skip_tests:
            fail("--skip-tests is only allowed with --dry-run")
        if args.allow_dirty:
            fail("--allow-dirty is only allowed with --dry-run")

    repo_root = Path(__file__).resolve().parent.parent
    for tool in ("go", "git"):
        if not shutil.which(tool):
            fail(f"{tool} is required")

    cache_raw = env_value(repo_root, "DEVELOP_CACHE_ROOT") or str(Path.home() / "develop" / "cache")
    artifact_raw = env_value(repo_root, "DEVELOP_ARTIFACT_ROOT") or str(Path.home() / "develop" / "artifacts")
    cache_root = Path(os.path.expanduser(cache_raw)).resolve()
    artifact_root = Path(os.path.expanduser(artifact_raw)).resolve()

    build_env = os.environ.copy()
    build_env.setdefault("GOMODCACHE", str(cache_root / "shared" / "go-mod"))
    build_env.setdefault("GOCACHE", str(cache_root / "shared" / "go-build"))

    git_dir_raw = run(["git", "rev-parse", "--git-dir"], cwd=repo_root, capture=True).stdout.strip()
    common_dir_raw = run(["git", "rev-parse", "--git-common-dir"], cwd=repo_root, capture=True).stdout.strip()
    git_dir_p = Path(git_dir_raw)
    common_dir_p = Path(common_dir_raw)
    if not git_dir_p.is_absolute():
        git_dir_p = repo_root / git_dir_p
    if not common_dir_p.is_absolute():
        common_dir_p = repo_root / common_dir_p
    if same_path(git_dir_p.resolve(), common_dir_p.resolve()):
        checkout = "main"
    else:
        top = Path(run(["git", "rev-parse", "--show-toplevel"], cwd=repo_root, capture=True).stdout.strip()).name
        checkout = "wt-" + re.sub(r"[_ ]", "-", top.lower())

    out_dir = cache_root / "workspaces" / SLUG / "staging" / checkout / tag
    bins_dir = out_dir / "bin"
    archive_dir = artifact_root / SLUG / version

    # 1. Working tree & tracked-file hygiene
    if not args.allow_dirty:
        check_git_clean(repo_root)

    # 2. Version metadata consistency (assets.go is the single source of truth)
    src_version = read_assets_version((repo_root / "assets.go").read_text(encoding="utf-8"))
    if src_version != version:
        fail(f'assets.go has Version = "{src_version}"; bump it to "{version}" and commit first')

    # 3. Optional Windows signing credentials
    sign_pfx_b64 = env_value(repo_root, "WINDOWS_SIGN_PFX_BASE64")
    sign_pfx_pass = env_value(repo_root, "WINDOWS_SIGN_PFX_PASSWORD")
    sign_ts_url = env_value(repo_root, "WINDOWS_SIGN_TIMESTAMP_URL") or "http://timestamp.digicert.com"
    sign_enabled = bool(sign_pfx_b64 and sign_pfx_pass)
    if sign_enabled:
        for tool in ("osslsigncode", "openssl"):
            if not shutil.which(tool):
                fail(f"{tool} is required to sign the Windows binaries")
    else:
        print("[release] no Windows signing certificate configured; leaving .exe files unsigned")

    # 4. Remote, branch, tag & version progression guards
    if not args.dry_run:
        if not shutil.which("gh"):
            fail("gh is required to publish")
        if run(["gh", "auth", "token", "-h", "github.com"], capture=True, check=False).returncode != 0:
            fail("gh is not logged in (run: gh auth login)")
        origin_url = run(["git", "remote", "get-url", "origin"], cwd=repo_root, capture=True, check=False).stdout.strip()
        if EXPECTED_REPO not in origin_url:
            fail(f'origin remote "{origin_url}" does not match expected repo {EXPECTED_REPO}')
        branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=repo_root, capture=True).stdout.strip()
        if branch != "main":
            fail(f"release from the main branch (current: {branch})")
        run(["git", "fetch", "-q", "origin", "main", "--tags"], cwd=repo_root)
        head_sha = run(["git", "rev-parse", "HEAD"], cwd=repo_root, capture=True).stdout.strip()
        origin_sha = run(["git", "rev-parse", "origin/main"], cwd=repo_root, capture=True).stdout.strip()
        if head_sha != origin_sha:
            fail("HEAD is not aligned with origin/main; push or pull first")
        if run(["git", "rev-parse", "-q", "--verify", f"refs/tags/{tag}"], cwd=repo_root, capture=True, check=False).returncode == 0:
            fail(f"local tag {tag} already exists; bump to a new version")
        if run(["git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}"], cwd=repo_root, capture=True).stdout.strip():
            fail(f"remote tag {tag} already exists on origin; bump to a new version")
        if run(["gh", "release", "view", tag], cwd=repo_root, capture=True, check=False).returncode == 0:
            fail(f"GitHub release {tag} already exists; bump to a new version")
        if archive_dir.exists():
            fail(f"{archive_dir} already exists; a published version is never overwritten")
    check_version_progression(repo_root, tag, version)

    if not args.skip_tests:
        print("[release] go vet / go test -race")
        run(["go", "vet", "./..."], cwd=repo_root, env=build_env)
        run(["go", "test", "-race", "./..."], cwd=repo_root, env=build_env)

    go_ver = run(["go", "version"], cwd=repo_root, env=build_env, capture=True).stdout.split()[2]
    print(f"[release] building {tag} with {go_ver} into {out_dir}")
    move_to_trash(out_dir)
    bins_dir.mkdir(parents=True, exist_ok=True)

    cleanup_paths: list[Path] = []
    plugin_stage = Path(str(out_dir) + ".plugin")
    try:
        for target_os, target_arch in TARGETS:
            ext = ".exe" if target_os == "windows" else ""
            out_bin = bins_dir / f"agytheme-{target_os}-{target_arch}{ext}"
            env = build_env.copy()
            env["GOOS"] = target_os
            env["GOARCH"] = target_arch
            env["CGO_ENABLED"] = "0"
            run(
                [
                    "go",
                    "build",
                    "-trimpath",
                    "-ldflags",
                    f"-s -w -X {MODULE}.Version={version}",
                    "-o",
                    str(out_bin),
                    "./cmd/agytheme",
                ],
                cwd=repo_root,
                env=env,
            )
            print(f"  {out_bin.name}")

        if sign_enabled:
            sign_windows_binaries(bins_dir, sign_pfx_b64, sign_pfx_pass, sign_ts_url, cleanup_paths)

        host_os = run(["go", "env", "GOOS"], cwd=repo_root, env=build_env, capture=True).stdout.strip()
        host_arch = run(["go", "env", "GOARCH"], cwd=repo_root, env=build_env, capture=True).stdout.strip()
        host_bin = bins_dir / f"agytheme-{host_os}-{host_arch}{'.exe' if host_os == 'windows' else ''}"

        def stage_plugin_for_os(target_os: str, dest: Path) -> None:
            if host_bin.is_file():
                run([str(host_bin), "stage-plugin", "--os", target_os, "--out", str(dest)], cwd=repo_root)
            else:
                run(
                    [
                        "go",
                        "run",
                        "-ldflags",
                        f"-X {MODULE}.Version={version}",
                        "./cmd/agytheme",
                        "stage-plugin",
                        "--os",
                        target_os,
                        "--out",
                        str(dest),
                    ],
                    cwd=repo_root,
                    env=build_env,
                )

        move_to_trash(plugin_stage)
        cleanup_paths.append(plugin_stage)
        stage_plugin_for_os(host_os, plugin_stage / "base")
        shutil.copy2(repo_root / "SKILL.md", plugin_stage / "base" / "SKILL.md")

        agy_bin = shutil.which("agy") or (
            str(Path.home() / ".local" / "bin" / "agy") if (Path.home() / ".local" / "bin" / "agy").is_file() else ""
        )
        if agy_bin:
            v = run([agy_bin, "plugin", "validate", str(plugin_stage / "base"), "--strict"], capture=True, check=False)
            if v.returncode != 0:
                fail("agy plugin validate rejected the plugin folder")
            print("  agy plugin validate: ok")

        def pack_plugin(suffix: str, stage_os: str, include_oses: list[str]) -> Path:
            zip_name = f"{PRODUCT}-{version}-{suffix}.zip"
            pack_root = plugin_stage / "pack"
            move_to_trash(pack_root)
            (pack_root / "agytheme" / "bin").mkdir(parents=True, exist_ok=True)
            (pack_root / "agytheme" / "references").mkdir(parents=True, exist_ok=True)
            stage_plugin_for_os(stage_os, pack_root / "agytheme")
            shutil.copy2(repo_root / "SKILL.md", pack_root / "agytheme" / "SKILL.md")
            for ref in sorted((repo_root / "references").glob("*.md")):
                shutil.copy2(ref, pack_root / "agytheme" / "references" / ref.name)
            for inc_os in include_oses:
                for b in sorted(bins_dir.glob(f"agytheme-{inc_os}-*")):
                    shutil.copy2(b, pack_root / "agytheme" / "bin" / b.name)
            zip_path = out_dir / zip_name
            entries = pack_zip(pack_root, zip_path)
            if "agytheme/plugin.json" not in entries:
                fail(f"{zip_name} is missing agytheme/plugin.json")
            if "agytheme/SKILL.md" not in entries:
                fail(f"{zip_name} is missing agytheme/SKILL.md")
            if not any(re.match(r"^agytheme/references/.*\.md$", e) for e in entries):
                fail(f"{zip_name} is missing agytheme/references/*.md")
            if not any(re.match(r"^agytheme/skills/agytheme/references/.*\.md$", e) for e in entries):
                fail(f"{zip_name} is missing agytheme/skills/agytheme/references/*.md")
            if not any(e.startswith("agytheme/bin/agytheme-") for e in entries):
                fail(f"{zip_name} is missing platform binaries")
            if any(".DS_Store" in e for e in entries):
                fail(f"{zip_name} contains .DS_Store")
            size_mb = zip_path.stat().st_size / (1024 * 1024)
            print(f"  {zip_name} ({size_mb:.1f}M)")
            return zip_path

        print("[release] packaging plugin zips")
        platform_specs = [
            ("darwin-universal", "darwin", ["darwin"]),
            ("windows-universal", "windows", ["windows"]),
            ("linux-universal", "linux", ["linux"]),
            ("all-platforms", "darwin", ["darwin", "windows", "linux"]),
        ]
        zip_paths = [pack_plugin(suf, stage_os, inc) for suf, stage_os, inc in platform_specs]
        move_to_trash(plugin_stage)
        if plugin_stage in cleanup_paths:
            cleanup_paths.remove(plugin_stage)

        sums_lines = [f"{sha256_file(zp)}  {zp.name}" for zp in sorted(zip_paths, key=lambda p: p.name)]
        sums_path = out_dir / "SHA256SUMS"
        sums_path.write_text("\n".join(sums_lines) + "\n", encoding="utf-8")

        if host_bin.is_file():
            reported = run([str(host_bin), "version"], capture=True).stdout.strip()
            if version not in reported:
                fail(f'{host_bin.name} reports "{reported}", expected {version}')
            print(f"[release] {host_bin.name} version -> {reported}")

        print(sums_path.read_text(encoding="utf-8"), end="")
        if args.dry_run:
            print(f"[release] dry run: the build is in {out_dir}; nothing was tagged, uploaded or archived")
            return

        run(["git", "tag", "-a", tag, "-m", f"AgyTheme {tag}"], cwd=repo_root)
        if not retry(3, 2, lambda: run(["git", "push", "-q", "origin", f"refs/tags/{tag}"], cwd=repo_root)):
            fail(f"failed to push tag {tag}")

        def create_release() -> None:
            if run(["gh", "release", "view", tag], cwd=repo_root, capture=True, check=False).returncode == 0:
                return
            cmd = ["gh", "release", "create", tag, "--verify-tag", "--generate-notes", "--title", tag]
            if "-" in version:
                cmd.append("--prerelease")
            run(cmd, cwd=repo_root)

        if not retry(3, 3, create_release):
            fail(f"failed to create GitHub release {tag}")
        upload_files = [str(zp) for zp in zip_paths] + [str(sums_path)]
        if not retry(3, 3, lambda: run(["gh", "release", "upload", tag, *upload_files, "--clobber"], cwd=repo_root)):
            fail(f"failed to upload assets for {tag}")
        url = run(["gh", "release", "view", tag, "--json", "url", "--jq", ".url"], cwd=repo_root, capture=True).stdout.strip()
        print(f"[release] published {url}")

        archive_stage = artifact_root / SLUG / f".staging-{version}-{os.getpid()}"
        move_to_trash(archive_stage)
        for suf, _, _ in platform_specs:
            zip_name = f"{PRODUCT}-{version}-{suf}.zip"
            pa_dir = archive_stage / suf
            pa_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(out_dir / zip_name, pa_dir / zip_name)
            matched = [line for line in sums_lines if line.endswith(f"  {zip_name}")]
            (pa_dir / "SHA256SUMS").write_text("\n".join(matched) + "\n", encoding="utf-8")
        shutil.move(str(archive_stage), str(archive_dir))
        move_to_trash(out_dir)
        print(f"[release] archived to {archive_dir}")
    finally:
        for p in list(cleanup_paths):
            move_to_trash(p)


if __name__ == "__main__":
    main()
