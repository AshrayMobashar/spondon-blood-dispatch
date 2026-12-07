"""Run smoke_test.py and fail only on *new* failures.

smoke_test.py exits non-zero on any failed assertion. A few are known to fail
on main today (see scripts/smoke_known_failures.txt); a job that is always red
teaches everyone to ignore it. This wrapper passes while the failures match
the known list, fails the build on any failure not on it, and reports known
failures that started passing so the list can be trimmed.

Usage (from backend/, with the API running):  python scripts/smoke_ci.py
"""
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
KNOWN_FILE = HERE / "smoke_known_failures.txt"


def main() -> int:
    known = {
        line.strip() for line in KNOWN_FILE.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.startswith("#")
    }
    proc = subprocess.run(
        [sys.executable, "smoke_test.py"], cwd=HERE.parent,
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    out = proc.stdout + proc.stderr
    print(out)

    failed = {m.group(1).strip() for m in re.finditer(r"^\s*FAIL\s+(.+)$", out, re.M)}
    summary = re.search(r"(\d+) passed, (\d+) failed", out)
    if not summary and proc.returncode != 0:
        print("smoke_test.py crashed before reporting results.")
        return 1

    new = sorted(failed - known)
    fixed = sorted(known - failed)
    lines = [f"Smoke test: {summary.group(0) if summary else 'all passed'}"]
    if new:
        lines += ["", "NEW failures (not in scripts/smoke_known_failures.txt):"] + [f"  - {n}" for n in new]
    if fixed:
        lines += ["", "Known failures now passing; remove them from the list:"] + [f"  - {f}" for f in fixed]
    if not new:
        lines += ["", f"No new failures ({len(failed)} known failure(s) still open)."]
    report = "\n".join(lines)
    print(report)

    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a", encoding="utf-8") as f:
            f.write("```\n" + report + "\n```\n")
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
