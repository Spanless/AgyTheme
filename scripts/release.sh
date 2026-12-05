#!/bin/sh
set -eu

TARGETS="darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64 windows/arm64"
MODULE="github.com/Spanless/AgyTheme"
EXPECTED_REPO="Spanless/AgyTheme"
SLUG="agy-theme"
PRODUCT="AgyTheme"

fail() {
  echo "[release] $*" >&2
  exit 1
}

retry() {
  max="$1"; delay="$2"; shift 2
  attempt=1
  while :; do
    if "$@"; then
      return 0
    fi
    if [ "$attempt" -ge "$max" ]; then
      return 1
    fi
    echo "[release] attempt $attempt/$max failed; retrying in ${delay}s..." >&2
    sleep "$delay"
    attempt=$((attempt + 1))
  done
}

env_value() {
  eval "current=\${$1:-}"
  if [ -n "$current" ]; then
    printf '%s' "$current"
  elif [ -f .env ]; then
    sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'
  fi
}

sign_tmp=""
plugin_stage=""
cleanup() {
  [ -z "$sign_tmp" ] || rm -rf "$sign_tmp"
  [ -z "$plugin_stage" ] || rm -rf "$plugin_stage"
}
trap cleanup EXIT INT TERM

abs_dir() {
  case "$1" in
    "~") printf '%s' "$HOME" ;;
    "~/"*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    /*) printf '%s' "$1" ;;
    *) printf '%s/%s' "$PWD" "$1" ;;
  esac
}

# Returns 1 if a > b, 0 if a == b, -1 if a < b (SemVer 2.0.0 with prerelease precedence).
semver_cmp() {
  awk -v a="$1" -v b="$2" '
    function cmp_num(x, y) { return (x + 0 > y + 0) ? 1 : ((x + 0 < y + 0) ? -1 : 0) }
    function is_num(s) { return s ~ /^[0-9]+$/ }
    BEGIN {
      ap = ""; bp = ""
      if (index(a, "-") > 0) { ap = substr(a, index(a, "-") + 1); a = substr(a, 1, index(a, "-") - 1) }
      if (index(b, "-") > 0) { bp = substr(b, index(b, "-") + 1); b = substr(b, 1, index(b, "-") - 1) }
      split(a, av, "."); split(b, bv, ".")
      for (i = 1; i <= 3; i++) {
        c = cmp_num(av[i], bv[i])
        if (c != 0) { print c; exit }
      }
      if (ap == "" && bp == "") { print 0; exit }
      if (ap == "") { print 1; exit }
      if (bp == "") { print -1; exit }
      na = split(ap, api, "."); nb = split(bp, bpi, ".")
      n = (na < nb) ? na : nb
      for (i = 1; i <= n; i++) {
        if (api[i] == bpi[i]) continue
        if (is_num(api[i]) && is_num(bpi[i])) { print cmp_num(api[i], bpi[i]); exit }
        if (is_num(api[i])) { print -1; exit }
        if (is_num(bpi[i])) { print 1; exit }
        print (api[i] > bpi[i]) ? 1 : -1; exit
      }
      print (na > nb) ? 1 : ((na < nb) ? -1 : 0)
    }
  '
}

latest_semver_tag() {
  best=""
  for t in $(git tag -l 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' || true); do
    if [ -z "$best" ]; then
      best="$t"
    elif [ "$(semver_cmp "${t#v}" "${best#v}")" -gt 0 ]; then
      best="$t"
    fi
  done
  printf '%s' "$best"
}

check_git_clean() {
  git_dir="$(git rev-parse --git-dir)"
  for marker in MERGE_HEAD REBASE_HEAD CHERRY_PICK_HEAD BISECT_LOG rebase-merge rebase-apply; do
    [ ! -e "$git_dir/$marker" ] || fail "git operation in progress ($marker); finish or abort it before releasing"
  done
  dirty="$(git status --porcelain --untracked-files=all)"
  if [ -n "$dirty" ]; then
    echo "$dirty" >&2
    fail "working tree is not clean; commit or remove all changes and untracked files before releasing"
  fi
  tracked_secrets="$(git ls-files | grep -E '(^|/)\.env($|\.)|(^|/)\.dev/|\.(pfx|p12|pem|key)$' | grep -Ev '(^|/)\.env\.(example|sample|template)$' || true)"
  if [ -n "$tracked_secrets" ]; then
    echo "$tracked_secrets" >&2
    fail "refusing to release while sensitive or local dev files are tracked by git"
  fi
}

check_version_progression() {
  latest_tag="$(latest_semver_tag)"
  if [ -z "$latest_tag" ]; then
    echo "[release] initial release detected ($tag)"
    return 0
  fi
  latest_ver="${latest_tag#v}"
  cmp="$(semver_cmp "$version" "$latest_ver")"
  if [ "$cmp" -le 0 ]; then
    fail "version $version must be strictly greater than latest released tag $latest_tag (bump version first)"
  fi
  commits_since="$(git rev-list --count "$latest_tag..HEAD")"
  if [ "$commits_since" -le 0 ]; then
    fail "HEAD has no new commits since $latest_tag; refusing to publish an identical release"
  fi
  prev_assets_ver="$(git show "$latest_tag:assets.go" 2>/dev/null | sed -n 's/^var Version = "\(.*\)"$/\1/p' || true)"
  prev_pkg_ver="$(git show "$latest_tag:package.json" 2>/dev/null | sed -n 's/^  "version": "\(.*\)",$/\1/p' || true)"
  if [ "$prev_assets_ver" = "$version" ] || [ "$prev_pkg_ver" = "$version" ]; then
    fail "version $version was not updated compared to $latest_tag"
  fi
  echo "[release] version progression ok: $latest_tag -> $tag ($commits_since commits)"
}

sign_windows() {
  sign_tmp="$(mktemp -d)"
  chmod 700 "$sign_tmp"
  printf '%s' "$sign_pfx_b64" | base64 -d > "$sign_tmp/sign.pfx" 2>/dev/null || fail "WINDOWS_SIGN_PFX_BASE64 is not valid base64"
  printf '%s' "$sign_pfx_pass" > "$sign_tmp/pass"
  openssl pkcs12 -in "$sign_tmp/sign.pfx" -passin "file:$sign_tmp/pass" -nokeys -clcerts 2>/dev/null \
    | openssl x509 > "$sign_tmp/cert.pem" 2>/dev/null || fail "cannot open the PFX in .env (wrong WINDOWS_SIGN_PFX_PASSWORD?)"
  echo "[release] signing Windows binaries as $(openssl x509 -in "$sign_tmp/cert.pem" -noout -subject | sed 's/^subject=//')"
  sign_one() {
    rm -f "$1.signed"
    osslsigncode sign -pkcs12 "$sign_tmp/sign.pfx" -readpass "$sign_tmp/pass" -h sha256 \
      -n "AgyTheme" -i "https://${MODULE}" -ts "$sign_ts_url" \
      -in "$1" -out "$1.signed" >/dev/null
  }
  for exe in "$bins"/agytheme-windows-*.exe; do
    retry 3 2 sign_one "$exe" || fail "signing $exe failed"
    mv "$exe.signed" "$exe"
    osslsigncode verify -in "$exe" >/dev/null 2>&1 \
      || osslsigncode verify -in "$exe" -CAfile "$sign_tmp/cert.pem" >/dev/null 2>&1 \
      || fail "signature check failed for $exe"
    echo "  signed ${exe##*/}"
  done
  rm -rf "$sign_tmp"
  sign_tmp=""
}

tag=""
dry_run=0
skip_tests=0
allow_dirty=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    --skip-tests) skip_tests=1 ;;
    --allow-dirty) allow_dirty=1 ;;
    -*) fail "unknown option $arg" ;;
    *) [ -z "$tag" ] || fail "only one tag may be given"; tag="$arg" ;;
  esac
done
[ -n "$tag" ] || fail "usage: scripts/release.sh vX.Y.Z [--dry-run] [--skip-tests] [--allow-dirty]"
echo "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' || fail "tag must look like v1.2.3 (got $tag)"
version="${tag#v}"

if [ "$dry_run" = 0 ]; then
  [ "$skip_tests" = 0 ] || fail "--skip-tests is only allowed with --dry-run"
  [ "$allow_dirty" = 0 ] || fail "--allow-dirty is only allowed with --dry-run"
fi

cd "$(dirname "$0")/.."
for tool in go git zip unzip awk; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is required"
done

cache_root="$(env_value DEVELOP_CACHE_ROOT)"
artifact_root="$(env_value DEVELOP_ARTIFACT_ROOT)"
cache_root="$(abs_dir "${cache_root:-$HOME/develop/cache}")"
artifact_root="$(abs_dir "${artifact_root:-$HOME/develop/artifacts}")"
export GOMODCACHE="${GOMODCACHE:-$cache_root/shared/go-mod}"
export GOCACHE="${GOCACHE:-$cache_root/shared/go-build}"
if [ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ]; then
  checkout="main"
else
  checkout="wt-$(basename "$(git rev-parse --show-toplevel)" | tr 'A-Z_ ' 'a-z--')"
fi
out="$cache_root/workspaces/$SLUG/staging/$checkout/$tag"
bins="$out/bin"
archive="$artifact_root/$SLUG/$version"

# 1. Working tree & tracked-file hygiene
if [ "$allow_dirty" = 0 ]; then
  check_git_clean
fi

# 2. Version metadata consistency across files
src_version="$(sed -n 's/^var Version = "\(.*\)"$/\1/p' assets.go)"
pkg_version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)"
[ "$src_version" = "$version" ] || fail "assets.go has Version = \"$src_version\"; bump it to \"$version\" and commit first"
[ "$pkg_version" = "$version" ] || fail "package.json has version \"$pkg_version\"; bump it to \"$version\" and commit first"

# 3. Signing credentials check
sign_pfx_b64="$(env_value WINDOWS_SIGN_PFX_BASE64)"
sign_pfx_pass="$(env_value WINDOWS_SIGN_PFX_PASSWORD)"
sign_ts_url="$(env_value WINDOWS_SIGN_TIMESTAMP_URL)"
[ -n "$sign_ts_url" ] || sign_ts_url="http://timestamp.digicert.com"
sign_enabled=0
if [ -n "$sign_pfx_b64" ] && [ -n "$sign_pfx_pass" ]; then
  sign_enabled=1
  for tool in osslsigncode openssl; do
    command -v "$tool" >/dev/null 2>&1 || fail "$tool is required to sign the Windows binaries (brew install $tool)"
  done
else
  echo "[release] no Windows signing certificate configured; leaving .exe files unsigned"
fi

# 4. Remote, branch, tag & version progression guards
if [ "$dry_run" = 0 ]; then
  command -v gh >/dev/null 2>&1 || fail "gh is required to publish"
  gh auth token -h github.com >/dev/null 2>&1 || fail "gh is not logged in (run: gh auth login)"
  origin_url="$(git remote get-url origin 2>/dev/null || true)"
  case "$origin_url" in
    *"$EXPECTED_REPO"* ) ;;
    *) fail "origin remote \"$origin_url\" does not match expected repo $EXPECTED_REPO" ;;
  esac
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || fail "release from the main branch (current: $(git rev-parse --abbrev-ref HEAD))"
  git fetch -q origin main --tags
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || fail "HEAD is not aligned with origin/main; push or pull first"
  if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
    fail "local tag $tag already exists; bump to a new version"
  fi
  if [ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]; then
    fail "remote tag $tag already exists on origin; bump to a new version"
  fi
  if gh release view "$tag" >/dev/null 2>&1; then
    fail "GitHub release $tag already exists; bump to a new version"
  fi
  [ ! -e "$archive" ] || fail "$archive already exists; a published version is never overwritten"
  check_version_progression
else
  check_version_progression
fi

if [ "$skip_tests" = 0 ]; then
  echo "[release] go vet / go test -race"
  go vet ./...
  go test -race ./...
fi

echo "[release] building $tag with $(go version | awk '{ print $3 }') into $out"
rm -rf "$out"
mkdir -p "$bins"
for target in $TARGETS; do
  os="${target%/*}"
  arch="${target#*/}"
  ext=""
  [ "$os" = windows ] && ext=".exe"
  bin="$bins/agytheme-${os}-${arch}${ext}"
  GOOS="$os" GOARCH="$arch" CGO_ENABLED=0 go build -trimpath \
    -ldflags "-s -w -X ${MODULE}.Version=${version}" -o "$bin" ./cmd/agytheme
  echo "  ${bin##*/}"
done
[ "$sign_enabled" = 0 ] || sign_windows

host="$bins/agytheme-$(go env GOOS)-$(go env GOARCH)"
[ "$(go env GOOS)" = windows ] && host="${host}.exe"

stage_plugin_for_os() {
  target_os="$1"
  dest="$2"
  if [ -x "$host" ]; then
    "$host" stage-plugin --os "$target_os" --out "$dest"
  else
    go run -ldflags "-X ${MODULE}.Version=${version}" ./cmd/agytheme stage-plugin --os "$target_os" --out "$dest"
  fi
}

plugin_stage="$out.plugin"
rm -rf "$plugin_stage"
stage_plugin_for_os "$(go env GOOS)" "$plugin_stage/base"
cp SKILL.md "$plugin_stage/base/SKILL.md"
if command -v agy >/dev/null 2>&1 || [ -x "$HOME/.local/bin/agy" ]; then
  agy_bin="$(command -v agy 2>/dev/null || echo "$HOME/.local/bin/agy")"
  "$agy_bin" plugin validate "$plugin_stage/base" --strict >/dev/null || fail "agy plugin validate rejected the plugin folder"
  echo "  agy plugin validate: ok"
fi

pack_plugin() {
  zip_name="${PRODUCT}-${version}-$1.zip"
  shift
  stage_os="$1"
  rm -rf "$plugin_stage/pack"
  mkdir -p "$plugin_stage/pack/agytheme/bin" "$plugin_stage/pack/agytheme/references"
  stage_plugin_for_os "$stage_os" "$plugin_stage/pack/agytheme"
  cp SKILL.md "$plugin_stage/pack/agytheme/SKILL.md"
  cp references/*.md "$plugin_stage/pack/agytheme/references/"
  for os in "$@"; do
    cp "$bins"/agytheme-"$os"-* "$plugin_stage/pack/agytheme/bin/"
  done
  find "$plugin_stage/pack" -name '.DS_Store' -delete
  chmod 755 "$plugin_stage"/pack/agytheme/bin/*
  (cd "$plugin_stage/pack" && zip -qrX "$out/${zip_name}" agytheme -x '*.DS_Store' '*/.DS_Store')
  zip_listing="$(unzip -Z1 "$out/${zip_name}")"
  echo "$zip_listing" | grep -qx 'agytheme/plugin.json' || fail "${zip_name} is missing agytheme/plugin.json"
  echo "$zip_listing" | grep -qx 'agytheme/mcp_config.json' || fail "${zip_name} is missing agytheme/mcp_config.json"
  echo "$zip_listing" | grep -qx 'agytheme/SKILL.md' || fail "${zip_name} is missing agytheme/SKILL.md"
  echo "$zip_listing" | grep -q '^agytheme/references/.*\.md$' || fail "${zip_name} is missing agytheme/references/*.md"
  echo "$zip_listing" | grep -q '^agytheme/skills/agytheme/references/.*\.md$' || fail "${zip_name} is missing agytheme/skills/agytheme/references/*.md"
  echo "$zip_listing" | grep -q '^agytheme/bin/agytheme-' || fail "${zip_name} is missing platform binaries"
  want_mcp_bin="agytheme"
  [ "$stage_os" = windows ] && want_mcp_bin="agytheme.exe"
  unzip -p "$out/${zip_name}" 'agytheme/mcp_config.json' | grep -Fq "\"\${PLUGIN_ROOT}/bin/${want_mcp_bin}\"" \
    || fail "${zip_name} mcp_config.json does not target \${PLUGIN_ROOT}/bin/${want_mcp_bin}"
  if echo "$zip_listing" | grep -q '\.DS_Store'; then
    fail "${zip_name} contains .DS_Store"
  fi
  echo "  ${zip_name} ($(du -h "$out/${zip_name}" | awk '{ print $1 }'))"
}

echo "[release] packaging plugin zips"
PLATFORMS="darwin-universal windows-universal linux-universal all-platforms"
pack_plugin darwin-universal darwin
pack_plugin windows-universal windows
pack_plugin linux-universal linux
pack_plugin all-platforms darwin windows linux
rm -rf "$plugin_stage"
plugin_stage=""

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
(cd "$out" && sha256 "${PRODUCT}-${version}"-*.zip > SHA256SUMS)
[ -s "$out/SHA256SUMS" ] || fail "SHA256SUMS is empty"

if [ -x "$host" ]; then
  reported="$("$host" version)"
  case "$reported" in
    *"$version"*) echo "[release] ${host##*/} version -> $reported" ;;
    *) fail "${host##*/} reports \"$reported\", expected $version" ;;
  esac
  if [ "$skip_tests" = 0 ]; then
    command -v bun >/dev/null 2>&1 || fail "bun is required for the runtime tests (or pass --skip-tests)"
    echo "[release] bun typecheck / bun test"
    bun install --no-env-file --frozen-lockfile >/dev/null
    bun --no-env-file run typecheck
    AGYTHEME_BIN="$host" bun --no-env-file test
  fi
fi

cat "$out/SHA256SUMS"
if [ "$dry_run" = 1 ]; then
  echo "[release] dry run: the build is in $out; nothing was tagged, uploaded or archived"
  exit 0
fi

git tag -a "$tag" -m "AgyTheme $tag"
retry 3 2 git push -q origin "refs/tags/$tag" || fail "failed to push tag $tag"
prerelease_flag=""
case "$version" in
  *-*) prerelease_flag="--prerelease" ;;
esac
create_release() {
  if gh release view "$tag" >/dev/null 2>&1; then
    return 0
  fi
  # shellcheck disable=SC2086
  gh release create "$tag" --verify-tag --generate-notes --title "$tag" $prerelease_flag
}
retry 3 3 create_release || fail "failed to create GitHub release $tag"
retry 3 3 gh release upload "$tag" "$out/${PRODUCT}-${version}"-*.zip "$out/SHA256SUMS" --clobber || fail "failed to upload assets for $tag"
echo "[release] published $(gh release view "$tag" --json url --jq .url)"

archive_stage="$artifact_root/$SLUG/.staging-$version-$$"
rm -rf "$archive_stage"
for pa in $PLATFORMS; do
  zip_name="${PRODUCT}-${version}-${pa}.zip"
  mkdir -p "$archive_stage/$pa"
  cp -p "$out/$zip_name" "$archive_stage/$pa/"
  grep "  ${zip_name}\$" "$out/SHA256SUMS" > "$archive_stage/$pa/SHA256SUMS"
done
mv "$archive_stage" "$archive" || fail "could not move the archive into $archive (left in $archive_stage)"
rm -rf "$out"
echo "[release] archived to $archive"
