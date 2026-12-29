# Contributing to AgyTheme

Issues and pull requests are welcome in English or Chinese.

- **Branches**:
  - `dev` is the default integration branch. Branch off `dev` (e.g. `feat/*`, `fix/*`, `docs/*`) and open PRs targeting `dev` (squash-merged; CI checks run automatically).
  - `master` is the app binary release branch and only accepts merge PRs from `dev`. Merging `dev` into `master` automatically builds and publishes the 3 platform zips (`darwin-universal`, `windows-universal`, `linux-universal`) + `SHA256SUMS` as a GitHub Release `vX.Y.Z`.
  - `themes` is the dedicated peer distribution branch for downloadable extension theme packs under `packs/`, completely decoupled from `master` and `assets.go`. PRs targeting `themes` require both `ci` and `themes-gate`; merging to `themes` selectively packages targeted packs and updates the rolling `themes-catalog` GitHub Release (`--latest=false`).
  - No direct or force pushes to `dev`, `master`, or `themes`.
- **Commits & PR titles**: Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat|fix|perf|refactor|docs|test|build|chore(scope): summary`).
- **Zero-config local toolchain** (Python 3.10+ stdlib only, Go, optional Node.js):

```bash
python dev.py doctor            # Inspect local toolchain
python dev.py check --changed   # Static hygiene, secrets, permanent deletes, JSON/JS/Python syntax, ruleset sync
python dev.py test              # Go vet, Go tests
python dev.py test-tools        # Tests of dev.py itself
python dev.py ci                # Full local CI (includes cross-OS go vet)
python dev.py package --no-sign # Rehearse 3-platform zip packaging locally
python dev.py check-themes      # Verify packs/, packs/release.json, SemVer bumps & targets
python dev.py package-themes    # Rehearse extension theme pack zips + themes-catalog.json
```

- **Tests**: Keep only tests whose failure would mean lost user data, a security hole, a broken update or release, or a broken contract with themes, Studio, or Antigravity.
  - Run one-off checks from the ignored `.dev/tmp/` folder and do not commit them. Small fixes do not need a regression test.
  - Tests must not depend on the date, network, Node.js, a browser, or the user's folders, and must not touch the Trash, user data, or running processes. Use `testkit.Isolate(t)` from `internal/testkit` for temporary folders.
- Enable opt-in local Git hooks with `git config core.hooksPath .githooks`.
- **Changelog & release notes standard (`CHANGELOG.md`)**:
  - Root [CHANGELOG.md](CHANGELOG.md) (`# Changelog / 更新日志`) is mandatory and embedded into the binary; `python dev.py check --version` enforces it and `python dev.py release` publishes `--notes-file` extracted directly from `## [X.Y.Z]` (never falling back to `--generate-notes` or raw GitHub `## What's Changed` / `**Full Changelog**:` dumps).
  - Use `## [X.Y.Z] - YYYY-MM-DD` version headings (leave no pending items under `## [Unreleased]` when releasing) and bilingual category headings: `### 新增 / Added`, `### 修复 / Fixed` (plus `### 调整 / Changed` or `### 移除 / Removed` only when needed).
  - Write each bullet as a concise Chinese + English two-line pair stating **only** user-visible additions or fixes in plain, crisp sentences—no internal technical jargon, no architectural implementation explanations, and no marketing or self-praise adjectives:
    ```markdown
    - 简短一句话说明新增了什么功能或修复了什么问题
      Concise one-sentence summary of what was added or fixed.
    ```
- App release preparation (maintainers): add the `## [X.Y.Z] - YYYY-MM-DD` bilingual section in `CHANGELOG.md`, bump `var Version` in `assets.go` on `dev`, verify `python dev.py check --version` prints `VERSION_OK`, then open a merge PR `dev` -> `master`.
- Extension theme release (maintainers): bump `packs/<id>/theme.json` `version` + `packs/release.json` (`packages` and `targets`), raise `minEngine` when the pack uses something newer (older clients keep the last version they can load), verify `python dev.py check-themes --base origin/themes` passes, then open a PR targeting `themes`.
- Security vulnerabilities must be reported privately via [SECURITY.md](SECURITY.md).
- By submitting a pull request you agree to license your contribution under the [MIT License](LICENSE).
