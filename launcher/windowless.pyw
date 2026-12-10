"""Windowless Windows 11 launcher wrapper for agy-lens-zh-tw."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CTL_SCRIPT = PROJECT_ROOT / "launcher" / "agy-ctl.mjs"
LOG_PATH = PROJECT_ROOT / "launcher" / "launcher.log"
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def _log_error(message: str) -> None:
    try:
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(f"[ERROR] {message}\n")
    except Exception:
        pass
    if sys.stderr is not None:
        print(message, file=sys.stderr)


def build_ctl_args(args: argparse.Namespace) -> list[str]:
    if args.stop:
        cmd = "stop"
    elif args.status:
        cmd = "status"
    else:
        cmd = "start"

    ctl_args = [str(CTL_SCRIPT), cmd, "--port", str(args.port)]
    if args.no_browser:
        ctl_args.append("--no-browser")
    if args.state_file:
        ctl_args.extend(["--state-file", args.state_file])
    return ctl_args


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AGY Monitor Windowless Launcher")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--start", action="store_true", help="Start AGY server")
    group.add_argument("--stop", action="store_true", help="Stop AGY server")
    group.add_argument("--status", action="store_true", help="Show AGY server status")
    parser.add_argument("--no-browser", action="store_true", help="Do not open browser on start")
    parser.add_argument("--port", type=int, default=9751, help="Server port (default 9751)")
    parser.add_argument("--state-file", default=None, help="Optional path to state.json")
    args = parser.parse_args(argv)

    node_exe = shutil.which("node")
    if not node_exe:
        _log_error("[agy-lens-zh-tw] ERROR: node executable not found on PATH.")
        return 1

    if not CTL_SCRIPT.is_file():
        _log_error(f"[agy-lens-zh-tw] ERROR: Missing controller script: {CTL_SCRIPT}")
        return 1

    cmd = [node_exe, *build_ctl_args(args)]
    windowless = sys.stdout is None

    if windowless:
        result = subprocess.run(
            cmd,
            cwd=str(PROJECT_ROOT),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=CREATE_NO_WINDOW,
        )
        if result.returncode != 0 and result.stderr:
            _log_error(result.stderr.strip())
        return result.returncode

    result = subprocess.run(
        cmd,
        cwd=str(PROJECT_ROOT),
        stdin=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW,
    )
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
