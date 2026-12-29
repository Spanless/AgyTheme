"""Go cross-OS vet, Go tests, and optional govulncheck (`python dev.py test`)."""

from __future__ import annotations

import shutil
from concurrent.futures import ThreadPoolExecutor
from typing import List, Sequence, Tuple

from devtool.context import DevContext, DevError, run_cmd, timed_step

CROSS_VET_TARGETS: Tuple[Tuple[str, str], ...] = (
    ("linux", "amd64"),
    ("darwin", "arm64"),
    ("windows", "amd64"),
)


def _run_cross_vet(ctx: DevContext) -> None:
    def vet_one(target: Tuple[str, str]) -> Tuple[str, int, str]:
        goos, goarch = target
        env = ctx.go_env(extra={"GOOS": goos, "GOARCH": goarch, "CGO_ENABLED": "0"})
        proc = run_cmd(["go", "vet", "./..."], cwd=ctx.root, env=env, capture=True, check=False)
        out = (proc.stderr or proc.stdout or "").strip()
        return f"{goos}/{goarch}", proc.returncode, out

    with timed_step("Cross-OS go vet (linux, darwin, windows)"):
        with ThreadPoolExecutor(max_workers=len(CROSS_VET_TARGETS)) as pool:
            results = list(pool.map(vet_one, CROSS_VET_TARGETS))
        failures: List[str] = []
        for label, rc, out in results:
            if rc != 0:
                failures.append(f"[{label}] go vet failed (exit {rc}):\n{out}")
            else:
                print(f"   go vet {label}: ok")
        if failures:
            raise DevError("\n".join(failures))


def run_test_command(
    ctx: DevContext,
    *,
    race: bool = False,
    cross_vet: bool = False,
    skip_go: bool = False,
    vuln: bool = False,
    run_pattern: str = "",
    packages: Sequence[str] = (),
) -> int:
    if not skip_go:
        if not shutil.which("go"):
            raise DevError("`go` is required to run Go tests.")
        if cross_vet:
            _run_cross_vet(ctx)
        else:
            with timed_step("go vet ./..."):
                run_cmd(["go", "vet", "./..."], cwd=ctx.root, env=ctx.go_env())

        test_args = ["go", "test"]
        if race:
            test_args.append("-race")
        if run_pattern:
            test_args.extend(["-run", run_pattern])
        test_args.extend(packages if packages else ["./..."])
        label = "go test -race" if race else "go test"
        with timed_step(label):
            run_cmd(test_args, cwd=ctx.root, env=ctx.go_env())

    if vuln:
        if not shutil.which("go"):
            raise DevError("`go` is required to run govulncheck.")
        with timed_step("govulncheck ./..."):
            run_cmd(
                ["go", "run", "golang.org/x/vuln/cmd/govulncheck@latest", "./..."],
                cwd=ctx.root,
                env=ctx.go_env(),
            )

    print("TEST_OK")
    return 0
