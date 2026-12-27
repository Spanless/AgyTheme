"""Extension theme-pack gate, selective packager & rolling GitHub Release publisher (`check-themes` / `package-themes` / `release-themes`)."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from devtool.context import (
    SEMVER_RE,
    DevContext,
    DevError,
    git,
    move_to_trash,
    retry,
    run_cmd,
    semver_key,
    sha256_file,
    timed_step,
)

DEFAULT_THEME_CATALOG_TAG = "themes-catalog"
THEME_RELEASE_TITLE = "AgyTheme Extension Themes"
RELEASE_MANIFEST_NAME = "release.json"
CATALOG_FILENAME = "themes-catalog.json"
SUMS_FILENAME = "SHA256SUMS"

TAG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
THEME_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
BUILTIN_FALLBACK_IDS: frozenset[str] = frozenset({"washi", "eclipse", "monolith", "classic"})
SLOT_AREAS: Tuple[str, ...] = (
    "window", "sidebar", "pane", "home", "composer", "chat", "request", "markdown", "menu", "dialog", "control", "dock", "studio",
)
THEME_PACK_FILES: Tuple[str, ...] = (
    "theme.json",
    "palette.json",
    "slots/shared.json",
    *(f"slots/{area}.json" for area in SLOT_AREAS),
    "base.css",
    "craft.css",
    "telemetry.css",
    "icons.css",
    "hook.js",
)
# Versions before this one refuse a theme.json with minEngine in it, so no theme can ask for less.
FIRST_ENGINE_WITH_CHECK = "0.5.0"
MAX_PREVIEW_BYTES = 128 * 1024
MAX_OFFICIAL_PACK_FILE_BYTES = 6 * 1024 * 1024


@dataclass(frozen=True)
class ThemeReleaseManifest:
    schema_version: int
    tag: str
    targets: Tuple[str, ...]
    packages: Dict[str, str]


@dataclass(frozen=True)
class ThemePackageEntry:
    id: str
    version: str
    asset: str
    zip_path: Path
    size_bytes: int
    sha256: str
    metadata: Dict[str, Any]


@dataclass(frozen=True)
class ThemeCatalog:
    """The two lists of themes-catalog.json. Clients without minEngine support read `themes` only."""

    themes: Tuple[Dict[str, Any], ...]
    releases: Tuple[Dict[str, Any], ...]

    @property
    def entries(self) -> Tuple[Dict[str, Any], ...]:
        return self.themes + self.releases


@dataclass(frozen=True)
class ThemePackagesResult:
    tag: str
    commit: str
    out_dir: Path
    catalog_path: Path
    sums_path: Path
    entries: Tuple[ThemePackageEntry, ...]
    catalog: ThemeCatalog


@dataclass(frozen=True)
class _InspectedPack:
    id: str
    version: str
    order: int
    asset: str
    pack_dir: Path
    zip_bytes: bytes
    size_bytes: int
    sha256: str
    metadata: Dict[str, Any]


def validate_release_tag(tag: Any) -> str:
    if not isinstance(tag, str) or not TAG_RE.match(tag):
        raise DevError(f"Invalid theme release tag {tag!r} (must match {TAG_RE.pattern})")
    return tag


def parse_pack_filter(raw: str) -> Optional[Tuple[str, ...]]:
    if not raw or not raw.strip():
        return None
    seen: List[str] = []
    for part in raw.split(","):
        pid = part.strip()
        if not pid or not THEME_ID_RE.match(pid):
            raise DevError(f"Invalid pack ID {part!r} in --packs")
        if pid not in seen:
            seen.append(pid)
    return tuple(seen)


def _discover_builtin_theme_ids(root: Path) -> Set[str]:
    ids: Set[str] = set(BUILTIN_FALLBACK_IDS)
    core_themes = root / "core" / "themes"
    if core_themes.is_dir():
        for entry in core_themes.iterdir():
            if entry.is_dir() and not entry.name.startswith((".", "_")):
                ids.add(entry.name)
    return ids


def _resolve_head_sha(root: Path) -> str:
    proc = git(root, "rev-parse", "HEAD", check=False)
    if proc.returncode == 0:
        return proc.stdout.strip()
    return ""


def load_release_manifest(packs_root: Path) -> ThemeReleaseManifest:
    manifest_path = packs_root / RELEASE_MANIFEST_NAME
    if not manifest_path.exists():
        raise DevError(f"Missing theme release manifest: {manifest_path}")
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise DevError(f"Non-regular or symlink release manifest: {manifest_path}")

    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise DevError(f"Invalid JSON in {manifest_path}: {exc}") from exc

    if not isinstance(data, dict):
        raise DevError(f"{manifest_path} root must be a JSON object")

    unknown_keys = sorted(set(data.keys()) - {"schemaVersion", "tag", "targets", "packages"})
    if unknown_keys:
        raise DevError(f"{manifest_path} contains unknown key(s): {', '.join(unknown_keys)}")

    schema_ver = data.get("schemaVersion")
    if isinstance(schema_ver, bool) or schema_ver != 1:
        raise DevError(f"{manifest_path} 'schemaVersion' must equal 1 (got {schema_ver!r})")

    tag = validate_release_tag(data.get("tag"))

    raw_packages = data.get("packages")
    if not isinstance(raw_packages, dict) or not raw_packages:
        raise DevError(f"{manifest_path} 'packages' must be a non-empty object mapping pack ID -> SemVer")

    packages: Dict[str, str] = {}
    for pid, ver in raw_packages.items():
        if not isinstance(pid, str) or not THEME_ID_RE.match(pid):
            raise DevError(f"{manifest_path} 'packages' has invalid pack ID {pid!r}")
        if not isinstance(ver, str) or ver != ver.strip() or not SEMVER_RE.match(ver):
            raise DevError(f"{manifest_path} 'packages[{pid!r}]' has invalid SemVer {ver!r}")
        packages[pid] = ver

    raw_targets = data.get("targets")
    if not isinstance(raw_targets, list):
        raise DevError(f"{manifest_path} 'targets' must be a list of pack IDs")

    targets: List[str] = []
    for item in raw_targets:
        if not isinstance(item, str) or not THEME_ID_RE.match(item):
            raise DevError(f"{manifest_path} 'targets' contains invalid pack ID {item!r}")
        if item in targets:
            raise DevError(f"{manifest_path} 'targets' contains duplicate pack ID {item!r}")
        if item not in packages:
            raise DevError(f"{manifest_path} 'targets' references undeclared pack {item!r}")
        targets.append(item)

    return ThemeReleaseManifest(
        schema_version=1,
        tag=tag,
        targets=tuple(targets),
        packages=packages,
    )


def build_theme_catalog(entries: Sequence[Dict[str, Any]]) -> ThemeCatalog:
    """Keep the newest version per theme, plus every older one that runs on an AgyTheme the newer ones do not support."""

    def engine(entry: Dict[str, Any]) -> tuple:
        return semver_key(str(entry.get("minEngine") or "0.0.0"))

    kept: List[Dict[str, Any]] = []
    for entry in sorted(entries, key=lambda e: semver_key(str(e["version"])), reverse=True):
        if all(e["id"] != entry["id"] or engine(entry) < engine(e) for e in kept):
            kept.append(entry)
    kept.sort(key=lambda e: (int(e.get("order") or 100), str(e["id"])))
    return ThemeCatalog(
        themes=tuple(e for e in kept if not e.get("minEngine")),
        releases=tuple(e for e in kept if e.get("minEngine")),
    )


def _extract_mode_palette(palette: Dict[str, Any], mode: str) -> Tuple[str, List[str]]:
    """Accent and swatches of a theme that is not installed. A field under `base` wins over the token, as in the engine."""

    def text(*path: str) -> str:
        node: Any = palette.get(mode)
        for key in path:
            node = node.get(key) if isinstance(node, dict) else None
        return str(node or "").strip()

    accent = (
        text("base", "brand", "accent")
        or text("tokens", "accent")
        or text("base", "brand", "primary")
        or text("tokens", "primary")
    )
    background = text("base", "surfaces", "background") or text("tokens", "background")
    swatches = (
        text("base", "surfaces", "shell") or text("tokens", "sidebar") or background,
        background,
        text("components", "surfaces", "composer")
        or text("tokens", "composer")
        or text("base", "surfaces", "popover")
        or text("base", "surfaces", "card")
        or text("tokens", "card"),
        accent,
    )
    return accent, [value for value in swatches if value]


def _unexpected_slot_files(pack_dir: Path) -> List[str]:
    slots = pack_dir / "slots"
    found = {f"slots/{p.relative_to(slots).as_posix()}" for p in slots.rglob("*")} if slots.is_dir() else set()
    return sorted(found - set(THEME_PACK_FILES))


def _encode_preview_image(pack_dir: Path, mode: str) -> str:
    candidates = (
        (f"preview-{mode}.webp", "image/webp"),
        (f"preview-{mode}.png", "image/png"),
        (f"preview-{mode}.jpg", "image/jpeg"),
    )
    for filename, mime in candidates:
        path = pack_dir / filename
        if not path.exists():
            continue
        if path.is_symlink() or not path.is_file():
            raise DevError(f"Non-regular or symlink preview file is not allowed: {path}")
        raw = path.read_bytes()
        if len(raw) > MAX_PREVIEW_BYTES:
            raise DevError(
                f"Preview image {path.name} in {pack_dir.name} is {len(raw)} bytes (limit {MAX_PREVIEW_BYTES})"
            )
        return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")
    return ""


def pack_theme_zip_bytes(pack_dir: Path, theme_id: str) -> bytes:
    """Pack whitelisted theme files deterministically into in-memory zip bytes (`<theme_id>/<file>`)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for name in THEME_PACK_FILES:
            fp = pack_dir / name
            if not fp.exists():
                continue
            if fp.is_symlink() or not fp.is_file():
                raise DevError(f"Non-regular or symlink file in theme pack {theme_id}: {name}")
            raw = fp.read_bytes()
            if len(raw) > MAX_OFFICIAL_PACK_FILE_BYTES:
                raise DevError(
                    f"packs/{theme_id}/{name} is {len(raw)} bytes (official limit {MAX_OFFICIAL_PACK_FILE_BYTES})"
                )
            arcname = f"{theme_id}/{name}"
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = (0o644 & 0xFFFF) << 16
            zf.writestr(info, raw)
    return buf.getvalue()


def pack_theme_zip(pack_dir: Path, theme_id: str, zip_path: Path) -> List[str]:
    """Pack whitelisted theme files deterministically into `<zip_path>`."""
    raw = pack_theme_zip_bytes(pack_dir, theme_id)
    zip_path.write_bytes(raw)
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        return zf.namelist()


def _require_min_engine(manifest: Dict[str, Any], label: str) -> str:
    need = manifest.get("minEngine")
    if not isinstance(need, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", need):
        raise DevError(f"{label} theme.json must declare the oldest AgyTheme it runs on as 'minEngine' X.Y.Z (got {need!r})")
    if semver_key(need) < semver_key(FIRST_ENGINE_WITH_CHECK):
        raise DevError(f"{label} theme.json 'minEngine' {need} is below {FIRST_ENGINE_WITH_CHECK}, the first version that reads it")
    return need


def _validate_zip_handle(zf: zipfile.ZipFile, label: str, theme_id: str) -> None:
    allowed = {f"{theme_id}/{name}" for name in THEME_PACK_FILES}
    names = set(zf.namelist())
    if f"{theme_id}/theme.json" not in names:
        raise DevError(f"{label} is missing {theme_id}/theme.json")
    if f"{theme_id}/palette.json" not in names:
        raise DevError(f"{label} is missing {theme_id}/palette.json")
    unexpected = sorted(names - allowed)
    if unexpected:
        raise DevError(f"{label} contains unexpected entries: {unexpected}")
    meta = json.loads(zf.read(f"{theme_id}/theme.json").decode("utf-8"))
    if str(meta.get("id", "")).strip() != theme_id:
        raise DevError(f"{label} theme.json id mismatch: {meta.get('id')!r} != {theme_id!r}")
    ver = meta.get("version")
    if not isinstance(ver, str) or ver != ver.strip() or not SEMVER_RE.match(ver):
        raise DevError(f"{label} theme.json has missing or invalid SemVer version: {ver!r}")
    _require_min_engine(meta, label)


def validate_theme_zip_bytes(zip_bytes: bytes, theme_id: str, label: str = "theme.zip") -> None:
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        _validate_zip_handle(zf, label, theme_id)


def validate_theme_zip(zip_path: Path, theme_id: str) -> None:
    with zipfile.ZipFile(zip_path, "r") as zf:
        _validate_zip_handle(zf, zip_path.name, theme_id)


def _inspect_all_packs(ctx: DevContext, src_root: Path) -> Tuple[ThemeReleaseManifest, List[_InspectedPack]]:
    if not src_root.is_dir():
        raise DevError(f"Official theme packs directory does not exist: {src_root}")

    rel_manifest = load_release_manifest(src_root)
    builtin_ids = _discover_builtin_theme_ids(ctx.root)

    pack_dirs: List[Path] = []
    for entry in sorted(src_root.iterdir()):
        if entry.name.startswith((".", "_")) or entry.name == RELEASE_MANIFEST_NAME:
            continue
        if entry.is_symlink():
            raise DevError(f"Symlink theme directory is not allowed: {entry}")
        if entry.is_dir():
            pack_dirs.append(entry)
        else:
            raise DevError(f"Unexpected non-directory file under packs/: {entry.name}")

    if not pack_dirs:
        raise DevError(f"No theme packs found under {src_root}")

    inspected: List[_InspectedPack] = []
    for pdir in pack_dirs:
        theme_id = pdir.name
        if not THEME_ID_RE.match(theme_id):
            raise DevError(f"Invalid official theme folder name: {theme_id!r}")
        if theme_id in builtin_ids:
            raise DevError(f"Official theme pack {theme_id!r} collides with built-in theme ID")

        theme_json_path = pdir / "theme.json"
        palette_json_path = pdir / "palette.json"
        if (
            not theme_json_path.is_file()
            or theme_json_path.is_symlink()
            or not palette_json_path.is_file()
            or palette_json_path.is_symlink()
        ):
            raise DevError(f"Theme pack {theme_id} must contain regular files theme.json and palette.json")

        manifest = json.loads(theme_json_path.read_text(encoding="utf-8"))
        palette = json.loads(palette_json_path.read_text(encoding="utf-8"))
        if not isinstance(manifest, dict) or not isinstance(palette, dict):
            raise DevError(f"packs/{theme_id}/theme.json and palette.json must be JSON objects")
        if str(manifest.get("id", "")).strip() != theme_id:
            raise DevError(f"packs/{theme_id}/theme.json id must equal folder name {theme_id!r}")

        name = str(manifest.get("name", "")).strip()
        if not name:
            raise DevError(f"packs/{theme_id}/theme.json is missing required 'name'")

        raw_version = manifest.get("version")
        if not isinstance(raw_version, str) or raw_version != raw_version.strip() or not SEMVER_RE.match(raw_version):
            raise DevError(
                f"packs/{theme_id}/theme.json must declare an explicit strict SemVer 'version' (got {raw_version!r})"
            )
        version = raw_version

        min_engine = _require_min_engine(manifest, f"packs/{theme_id}")
        unexpected = _unexpected_slot_files(pdir)
        if unexpected:
            raise DevError(f"packs/{theme_id} has files AgyTheme does not read: {', '.join(unexpected)}")

        if palette.get("version") != 2 or not isinstance(palette.get("light"), dict) or not isinstance(palette.get("dark"), dict):
            raise DevError(f"packs/{theme_id}/palette.json must declare version: 2 with light and dark sections")

        raw_order = manifest.get("order")
        if raw_order is None:
            order = 100
        elif isinstance(raw_order, bool) or not isinstance(raw_order, int):
            raise DevError(f"packs/{theme_id}/theme.json 'order' must be an integer (got {raw_order!r})")
        else:
            order = raw_order if raw_order != 0 else 100

        asset_name = f"theme-{theme_id}-{version}.zip"
        zip_bytes = pack_theme_zip_bytes(pdir, theme_id)
        validate_theme_zip_bytes(zip_bytes, theme_id, label=asset_name)
        digest = hashlib.sha256(zip_bytes).hexdigest()
        size_bytes = len(zip_bytes)

        dark_accent, dark_swatches = _extract_mode_palette(palette, "dark")
        light_accent, light_swatches = _extract_mode_palette(palette, "light")
        hook_path = pdir / "hook.js"
        icons_path = pdir / "icons.css"
        has_scene = hook_path.is_file() and ("createLiveScene" in hook_path.read_text(encoding="utf-8"))
        has_icons = icons_path.is_file() and ("--ag-ico-" in icons_path.read_text(encoding="utf-8"))

        entry_meta: Dict[str, Any] = {
            "id": theme_id,
            "name": name,
            "subtitle": str(manifest.get("subtitle", "")).strip(),
            "description": str(manifest.get("description", "")).strip(),
            "version": version,
            "minEngine": min_engine,
            "order": order,
            "asset": asset_name,
            "sizeBytes": size_bytes,
            "sha256": digest,
            "hasScene": has_scene,
            "hasIconPack": has_icons,
            "accent": {"dark": dark_accent, "light": light_accent},
            "swatches": {"dark": dark_swatches, "light": light_swatches},
        }
        if isinstance(manifest.get("sceneSubtitle"), dict):
            entry_meta["sceneSubtitle"] = manifest["sceneSubtitle"]
        if isinstance(manifest.get("stageFallback"), dict):
            entry_meta["stageFallback"] = manifest["stageFallback"]
        if isinstance(manifest.get("preview"), dict):
            entry_meta["preview"] = manifest["preview"]

        preview_light = _encode_preview_image(pdir, "light")
        preview_dark = _encode_preview_image(pdir, "dark")
        if preview_light:
            entry_meta["previewLight"] = preview_light
        if preview_dark:
            entry_meta["previewDark"] = preview_dark

        inspected.append(
            _InspectedPack(
                id=theme_id,
                version=version,
                order=order,
                asset=asset_name,
                pack_dir=pdir,
                zip_bytes=zip_bytes,
                size_bytes=size_bytes,
                sha256=digest,
                metadata=entry_meta,
            )
        )

    discovered_ids = {p.id for p in inspected}
    declared_ids = set(rel_manifest.packages.keys())
    missing_in_rel = sorted(discovered_ids - declared_ids)
    if missing_in_rel:
        raise DevError(f"packs/release.json 'packages' is missing pack(s): {', '.join(missing_in_rel)}")
    unknown_in_rel = sorted(declared_ids - discovered_ids)
    if unknown_in_rel:
        raise DevError(f"packs/release.json 'packages' declares non-existent pack(s): {', '.join(unknown_in_rel)}")

    for p in inspected:
        rel_ver = rel_manifest.packages[p.id]
        if rel_ver != p.version:
            raise DevError(
                f"Version mismatch for pack {p.id!r}: packs/{p.id}/theme.json has {p.version!r}, "
                f"packs/release.json has {rel_ver!r}"
            )

    inspected.sort(key=lambda item: (item.order, item.id))
    return rel_manifest, inspected


def _resolve_selected_ids(
    rel_manifest: ThemeReleaseManifest,
    available_ids: Set[str],
    *,
    packs: Optional[Sequence[str]],
    only_targets: bool,
) -> Set[str]:
    if packs is not None:
        unknown = [pid for pid in packs if pid not in available_ids]
        if unknown:
            raise DevError(f"Unknown theme pack(s) in --packs: {', '.join(unknown)}")
        return set(packs)
    if only_targets:
        return set(rel_manifest.targets)
    return set(available_ids)


def check_themes(
    ctx: DevContext,
    *,
    packs_dir: Optional[Path] = None,
    base: str = "",
    packs: Optional[Sequence[str]] = None,
    allow_same_version: bool = False,
) -> ThemeReleaseManifest:
    """Validate packs/release.json, all packs/<id>/, deterministic zips, and git change/SemVer bump gates."""
    src_root = (packs_dir or (ctx.root / "packs")).resolve()
    rel_manifest, inspected = _inspect_all_packs(ctx, src_root)
    available_ids = {p.id for p in inspected}

    for p in inspected:
        second_pass = pack_theme_zip_bytes(p.pack_dir, p.id)
        if second_pass != p.zip_bytes:
            raise DevError(f"Non-deterministic zip output detected for packs/{p.id}")

    if packs is not None:
        unknown = [pid for pid in packs if pid not in available_ids]
        if unknown:
            raise DevError(f"Unknown theme pack(s) in --packs: {', '.join(unknown)}")
        effective_targets = set(packs)
    else:
        effective_targets = set(rel_manifest.targets)

    raw_base = base.strip()
    is_zero_sha = bool(raw_base) and set(raw_base) == {"0"}
    resolved_base = ""
    if raw_base and not is_zero_sha:
        rev = git(ctx.root, "rev-parse", "--verify", "--quiet", f"{raw_base}^{{commit}}", check=False)
        if rev.returncode == 0 and rev.stdout.strip():
            resolved_base = rev.stdout.strip()
        elif raw_base in ("origin/themes", "refs/remotes/origin/themes", "themes"):
            resolved_base = ""
        else:
            raise DevError(f"Base git ref {raw_base!r} could not be resolved")

    if not resolved_base:
        if not effective_targets:
            raise DevError("packs/release.json 'targets' must be non-empty when no base ref exists (bootstrap mode)")
        return rel_manifest

    try:
        rel_prefix = src_root.relative_to(ctx.root.resolve()).as_posix()
    except ValueError:
        rel_prefix = "packs"

    changed_pack_ids: Set[str] = set()
    prefix_slash = f"{rel_prefix}/"

    def _collect_pack_id(rel_path: str) -> None:
        norm = rel_path.strip().replace("\\", "/")
        if not norm.startswith(prefix_slash):
            return
        rest = norm[len(prefix_slash) :]
        parts = rest.split("/", 1)
        if len(parts) < 2:
            return
        folder = parts[0]
        if folder and not folder.startswith((".", "_")):
            changed_pack_ids.add(folder)

    diff_proc = git(ctx.root, "diff", "--name-status", "--no-renames", resolved_base, "--", prefix_slash)
    for line in diff_proc.stdout.splitlines():
        cols = line.split("\t")
        if len(cols) >= 2:
            _collect_pack_id(cols[-1])

    untracked_proc = git(ctx.root, "ls-files", "--others", "--exclude-standard", "--", prefix_slash, check=False)
    if untracked_proc.returncode == 0:
        for line in untracked_proc.stdout.splitlines():
            _collect_pack_id(line)

    violations: List[str] = []
    for p in inspected:
        old_proc = git(ctx.root, "show", f"{resolved_base}:{rel_prefix}/{p.id}/theme.json", check=False)
        if old_proc.returncode != 0:
            if p.id not in effective_targets:
                violations.append(
                    f"packs/{p.id}: newly added pack vs {raw_base} must be listed in packs/release.json 'targets' (or --packs)"
                )
            continue

        try:
            old_meta = json.loads(old_proc.stdout)
        except json.JSONDecodeError:
            old_meta = {}
        old_ver = str(old_meta.get("version") or "").strip() if isinstance(old_meta, dict) else ""
        has_valid_old = bool(old_ver and SEMVER_RE.match(old_ver))
        version_bumped = (not has_valid_old) or (semver_key(p.version) > semver_key(old_ver))

        if p.id in changed_pack_ids:
            if not version_bumped:
                violations.append(
                    f"packs/{p.id}: pack files changed vs {raw_base}, so theme.json version ({p.version}) "
                    f"must be strictly greater than {old_ver}"
                )
            if p.id not in effective_targets:
                violations.append(
                    f"packs/{p.id}: pack files changed vs {raw_base}, so {p.id!r} must be listed in "
                    "packs/release.json 'targets' (or --packs)"
                )
        elif p.id in effective_targets and not allow_same_version:
            if not version_bumped:
                violations.append(
                    f"packs/{p.id}: listed in release targets without bumping version ({p.version} <= {old_ver} in {raw_base})"
                )

    if violations:
        raise DevError("Theme release gate failed:\n  - " + "\n  - ".join(violations))

    return rel_manifest


def _write_catalog_and_sums(
    dest: Path,
    *,
    tag: str,
    commit: str,
    themes: ThemeCatalog,
    sum_entries: Sequence[Tuple[str, str]],
) -> Tuple[Path, Path]:
    catalog: Dict[str, Any] = {
        "schemaVersion": 1,
        "tag": tag,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    if commit:
        catalog["commit"] = commit
    catalog["themes"] = list(themes.themes)
    if themes.releases:
        catalog["releases"] = list(themes.releases)

    catalog_path = dest / CATALOG_FILENAME
    catalog_path.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )

    all_sums = list(sum_entries) + [(sha256_file(catalog_path), catalog_path.name)]
    all_sums.sort(key=lambda item: item[1])
    sums_lines = [f"{digest}  {name}" for digest, name in all_sums]
    sums_path = dest / SUMS_FILENAME
    sums_path.write_text("\n".join(sums_lines) + "\n", encoding="utf-8", newline="\n")
    return catalog_path, sums_path


def build_theme_packages(
    ctx: DevContext,
    *,
    packs_dir: Optional[Path] = None,
    out_dir: Optional[Path] = None,
    tag: str = "",
    packs: Optional[Sequence[str]] = None,
    only_targets: bool = False,
) -> ThemePackagesResult:
    """Package extension themes under `packs/` into zip bundles + themes-catalog.json + SHA256SUMS."""
    src_root = (packs_dir or (ctx.root / "packs")).resolve()
    rel_manifest, inspected = _inspect_all_packs(ctx, src_root)
    effective_tag = validate_release_tag(tag if tag else rel_manifest.tag)
    selected_ids = _resolve_selected_ids(
        rel_manifest,
        {p.id for p in inspected},
        packs=packs,
        only_targets=only_targets,
    )

    dest = out_dir.resolve() if out_dir else ctx.staging_dir("theme-packages")
    dest.mkdir(parents=True, exist_ok=True)

    head_sha = _resolve_head_sha(ctx.root)
    packaged: List[ThemePackageEntry] = []
    for p in inspected:
        if p.id not in selected_ids:
            continue
        zip_path = dest / p.asset
        zip_path.write_bytes(p.zip_bytes)
        validate_theme_zip(zip_path, p.id)
        packaged.append(
            ThemePackageEntry(
                id=p.id,
                version=p.version,
                asset=p.asset,
                zip_path=zip_path,
                size_bytes=p.size_bytes,
                sha256=p.sha256,
                metadata=p.metadata,
            )
        )

    catalog = build_theme_catalog([p.metadata for p in inspected])
    sum_entries = [(e.sha256, e.asset) for e in packaged]
    catalog_path, sums_path = _write_catalog_and_sums(
        dest,
        tag=effective_tag,
        commit=head_sha,
        themes=catalog,
        sum_entries=sum_entries,
    )
    keep_names = {e.asset for e in packaged} | {catalog_path.name, sums_path.name}
    for existing in dest.iterdir():
        if existing.name not in keep_names:
            move_to_trash(existing)

    return ThemePackagesResult(
        tag=effective_tag,
        commit=head_sha,
        out_dir=dest,
        catalog_path=catalog_path,
        sums_path=sums_path,
        entries=tuple(packaged),
        catalog=catalog,
    )


def run_check_themes_command(
    ctx: DevContext,
    *,
    base: str = "",
    packs: str = "",
    allow_same_version: bool = False,
) -> int:
    pack_filter = parse_pack_filter(packs)
    with timed_step("Verify extension theme packs & release targets"):
        rel = check_themes(
            ctx,
            base=base,
            packs=pack_filter,
            allow_same_version=allow_same_version,
        )
    targets = list(pack_filter) if pack_filter is not None else list(rel.targets)
    print(f"   packages={len(rel.packages)}, targets={targets}, tag={rel.tag}")
    print(f"THEME_CHECK_OK: {rel.tag}")
    return 0


def run_package_themes_command(
    ctx: DevContext,
    *,
    out_dir: Optional[Path] = None,
    tag: str = "",
    packs: str = "",
    only_targets: bool = False,
) -> int:
    pack_filter = parse_pack_filter(packs)
    with timed_step("Package extension theme packs"):
        res = build_theme_packages(
            ctx,
            out_dir=out_dir,
            tag=tag,
            packs=pack_filter,
            only_targets=only_targets,
        )
    for e in res.entries:
        print(f"   {e.asset} ({e.size_bytes // 1024} KB) sha256={e.sha256[:12]}...")
    print(
        f"   {CATALOG_FILENAME} ({res.catalog_path.stat().st_size // 1024} KB, "
        f"{len(res.catalog.entries)} catalog theme(s), {len(res.entries)} packaged zip(s))"
    )
    print(f"THEME_PACKAGE_OK: {res.out_dir}")
    return 0


def _fetch_existing_release_state(repo: str, tag: str) -> Optional[Tuple[Set[str], List[Dict[str, Any]]]]:
    view_proc = run_cmd(
        ["gh", "release", "view", tag, "--repo", repo, "--json", "assets"],
        capture=True,
        check=False,
    )
    if view_proc.returncode != 0:
        return None
    try:
        view_data = json.loads(view_proc.stdout)
    except json.JSONDecodeError as exc:
        raise DevError(f"Failed to parse gh release view JSON for {tag}: {exc}") from exc

    raw_assets = view_data.get("assets") if isinstance(view_data, dict) else []
    asset_names = {
        str(item.get("name", "")).strip()
        for item in (raw_assets or [])
        if isinstance(item, dict) and str(item.get("name", "")).strip()
    }

    published: List[Dict[str, Any]] = []
    if CATALOG_FILENAME in asset_names:
        dl_proc = run_cmd(
            ["gh", "release", "download", tag, "--repo", repo, "--pattern", CATALOG_FILENAME, "--output", "-"],
            capture=True,
            check=False,
        )
        if dl_proc.returncode != 0:
            raise DevError(f"Failed to download existing {CATALOG_FILENAME} from GitHub Release {tag}")
        try:
            prev_cat = json.loads(dl_proc.stdout)
        except json.JSONDecodeError as exc:
            raise DevError(f"Existing {CATALOG_FILENAME} on {tag} is invalid JSON: {exc}") from exc
        if not isinstance(prev_cat, dict):
            raise DevError(f"Existing {CATALOG_FILENAME} on {tag} must be a JSON object")
        published = [*(prev_cat.get("themes") or []), *(prev_cat.get("releases") or [])]

    return asset_names, published


def plan_rolling_release(
    inspected: Sequence[_InspectedPack],
    requested_targets: Set[str],
    existing_state: Optional[Tuple[Set[str], List[Dict[str, Any]]]],
) -> Tuple[List[_InspectedPack], ThemeCatalog, List[str]]:
    """Compute (packs_to_upload, final_catalog, stale_zip_assets_to_delete)."""
    existing_assets, published = existing_state or (set(), [])
    ids = {p.id for p in inspected}
    entries = {(e["id"], e["version"]): e for e in published if e["id"] in ids and e["asset"] in existing_assets}
    to_upload: List[_InspectedPack] = []

    for p in inspected:
        prev = entries.get((p.id, p.version))
        if p.id in requested_targets or prev is None:
            to_upload.append(p)
            entries[p.id, p.version] = p.metadata
        elif prev["sha256"].lower() != p.sha256.lower():
            raise DevError(
                f"Non-targeted pack {p.id!r} ({p.asset}) differs from published catalog "
                f"(local sha256={p.sha256[:12]}, published sha256={prev['sha256'][:12]}). "
                f"Bump packs/{p.id}/theme.json version and add {p.id!r} to packs/release.json 'targets'."
            )

    catalog = build_theme_catalog(list(entries.values()))
    active_assets = {str(t["asset"]) for t in catalog.entries}
    stale_zips = sorted(
        name
        for name in existing_assets
        if name not in active_assets and name.startswith("theme-") and name.endswith(".zip")
    )
    return to_upload, catalog, stale_zips


def _format_size_bytes(size_bytes: int) -> str:
    if size_bytes >= 1024 * 1024:
        return f"{size_bytes / (1024 * 1024):.2f} MiB"
    return f"{max(1, round(size_bytes / 1024))} KiB"


def format_theme_release_notes(themes: Sequence[Dict[str, Any]]) -> str:
    """Render formal Markdown release notes for the rolling themes-catalog GitHub Release."""
    lines = [
        "Downloadable extension theme packs for **AgyTheme**, distributed via the rolling "
        "`themes-catalog` release channel and decoupled from main application binary releases.",
        "",
        "| Theme | ID | Version | AgyTheme | Package | Size | SHA-256 |",
        "| :--- | :--- | :--- | :--- | :--- | ---: | :--- |",
    ]
    for t in themes:
        name = str(t.get("name", "")).strip().replace("|", "\\|")
        tid = str(t.get("id", "")).strip()
        ver = str(t.get("version", "")).strip()
        asset = str(t.get("asset", "")).strip()
        size_str = _format_size_bytes(int(t.get("sizeBytes") or 0))
        digest = str(t.get("sha256", "")).strip().lower()
        engine = f"{t['minEngine']} or newer" if t.get("minEngine") else f"before {FIRST_ENGINE_WITH_CHECK}"
        lines.append(f"| **{name}** | `{tid}` | `v{ver}` | {engine} | `{asset}` | {size_str} | `{digest}` |")
    lines.extend(
        [
            "",
            "> Install, update, or uninstall extension packs on demand via **AgyTheme Studio → 主题 → 拓展主题** "
            "into `<data>/store/themes/<id>/` (verified with constant-time SHA-256). Published with `--latest=false` "
            "so main app binary releases (`/releases/latest`) remain completely unaffected.",
        ]
    )
    return "\n".join(lines)


def build_theme_release_commands(
    *,
    repo: str,
    tag: str,
    head_sha: str,
    notes_file: Path,
    uploaded_zips: Sequence[Path],
    catalog_path: Path,
    sums_path: Path,
    stale_zips: Sequence[str],
    is_initial: bool,
) -> List[Tuple[str, List[str]]]:
    """Build atomic gh CLI commands for initial draft-then-publish or zero-404 rolling updates."""
    steps: List[Tuple[str, List[str]]] = []
    if is_initial:
        upload_assets: List[Path] = list(uploaded_zips) + [catalog_path, sums_path]
        steps.append(
            (
                f"Create draft GitHub Release {tag}",
                [
                    "gh",
                    "release",
                    "create",
                    tag,
                    *(str(a) for a in upload_assets),
                    "--repo",
                    repo,
                    "--draft",
                    "--target",
                    head_sha,
                    "--title",
                    THEME_RELEASE_TITLE,
                    "--notes-file",
                    str(notes_file),
                ],
            )
        )
        steps.append(
            (
                f"Publish GitHub Release {tag} (--latest=false)",
                [
                    "gh",
                    "release",
                    "edit",
                    tag,
                    "--repo",
                    repo,
                    "--draft=false",
                    "--latest=false",
                ],
            )
        )
        return steps

    if uploaded_zips:
        steps.append(
            (
                f"Upload theme package zip(s) to {tag}",
                [
                    "gh",
                    "release",
                    "upload",
                    tag,
                    *(str(z) for z in uploaded_zips),
                    "--repo",
                    repo,
                    "--clobber",
                ],
            )
        )
    steps.append(
        (
            f"Upload {CATALOG_FILENAME} and {SUMS_FILENAME} to {tag}",
            [
                "gh",
                "release",
                "upload",
                tag,
                str(catalog_path),
                str(sums_path),
                "--repo",
                repo,
                "--clobber",
            ],
        )
    )
    steps.append(
        (
            f"Update release notes for {tag} (--latest=false)",
            [
                "gh",
                "release",
                "edit",
                tag,
                "--repo",
                repo,
                "--title",
                THEME_RELEASE_TITLE,
                "--notes-file",
                str(notes_file),
                "--draft=false",
                "--latest=false",
            ],
        )
    )
    for old_asset in stale_zips:
        steps.append(
            (
                f"Prune superseded asset {old_asset} from {tag}",
                [
                    "gh",
                    "release",
                    "delete-asset",
                    tag,
                    old_asset,
                    "--repo",
                    repo,
                    "--yes",
                ],
            )
        )
    return steps


def run_release_themes_command(
    ctx: DevContext,
    *,
    tag: str = "",
    packs: str = "",
    dry_run: bool = False,
    out_dir: Optional[Path] = None,
) -> int:
    from devtool.commands.release import resolve_github_repo

    src_root = (ctx.root / "packs").resolve()
    rel_manifest, inspected = _inspect_all_packs(ctx, src_root)
    effective_tag = validate_release_tag(tag if tag else rel_manifest.tag)
    pack_filter = parse_pack_filter(packs)
    requested_targets = _resolve_selected_ids(
        rel_manifest,
        {p.id for p in inspected},
        packs=pack_filter,
        only_targets=True,
    )

    repo = resolve_github_repo(ctx)
    head_sha = _resolve_head_sha(ctx.root)
    if not dry_run and not head_sha:
        raise DevError("Cannot resolve git HEAD commit SHA for theme release")

    dest = out_dir.resolve() if out_dir else ctx.staging_dir("theme-packages")
    dest.mkdir(parents=True, exist_ok=True)

    existing_state = None if dry_run else _fetch_existing_release_state(repo, effective_tag)
    if dry_run:
        to_upload = [p for p in inspected if p.id in requested_targets]
        catalog = build_theme_catalog([p.metadata for p in inspected])
        stale_zips: List[str] = []
    else:
        to_upload, catalog, stale_zips = plan_rolling_release(inspected, requested_targets, existing_state)

    uploaded_zips: List[Path] = []
    for p in to_upload:
        zp = dest / p.asset
        zp.write_bytes(p.zip_bytes)
        validate_theme_zip(zp, p.id)
        uploaded_zips.append(zp)

    sum_entries = [(str(t["sha256"]), str(t["asset"])) for t in catalog.entries]
    catalog_path, sums_path = _write_catalog_and_sums(
        dest,
        tag=effective_tag,
        commit=head_sha,
        themes=catalog,
        sum_entries=sum_entries,
    )

    upload_assets: List[Path] = uploaded_zips + [catalog_path, sums_path]
    names = ", ".join(a.name for a in upload_assets)

    notes = format_theme_release_notes(catalog.entries)
    notes_file = dest / "RELEASE_NOTES.md"
    notes_file.write_text(notes + "\n", encoding="utf-8", newline="\n")
    keep_names = {a.name for a in upload_assets} | {notes_file.name}
    for existing in dest.iterdir():
        if existing.name not in keep_names:
            move_to_trash(existing)

    if dry_run:
        print(f"Dry run: target repo={repo}, tag={effective_tag}, commit={head_sha or '<none>'} (--latest=false)")
        print(f"  targeted upload assets: [{names}]")
        print(
            f"  if release {effective_tag} absent: gh release create {effective_tag} ... "
            f"--draft --target {head_sha or 'HEAD'} --title {THEME_RELEASE_TITLE!r} --notes-file {notes_file.name}, "
            f"then gh release edit {effective_tag} --draft=false --latest=false"
        )
        print(
            f"  if release {effective_tag} exists: verify non-targeted sha256 against live {CATALOG_FILENAME}, "
            f"keep the versions older AgyTheme clients need, upload zip(s) first, upload {CATALOG_FILENAME} + {SUMS_FILENAME} second, "
            f"gh release edit {effective_tag} --draft=false --latest=false, then prune superseded theme-*.zip assets"
        )
        print(f"THEME_RELEASE_DRY_RUN_OK: {effective_tag}")
        return 0

    release_steps = build_theme_release_commands(
        repo=repo,
        tag=effective_tag,
        head_sha=head_sha,
        notes_file=notes_file,
        uploaded_zips=uploaded_zips,
        catalog_path=catalog_path,
        sums_path=sums_path,
        stale_zips=stale_zips,
        is_initial=(existing_state is None),
    )
    with timed_step(f"Publish theme catalog release {effective_tag}"):
        for label, cmd in release_steps:
            delay = 2.0 if "delete-asset" in cmd else 3.0
            if not retry(3, delay, lambda c=cmd: run_cmd(c)):
                raise DevError(f"Failed step '{label}' while publishing {effective_tag}.")

    print(f"THEME_RELEASE_OK: https://github.com/{repo}/releases/tag/{effective_tag}")
    return 0
