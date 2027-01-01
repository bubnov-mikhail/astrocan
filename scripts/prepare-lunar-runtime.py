#!/usr/bin/env python3
"""Собрать автономный решатель Луны для каталога приложения."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENV_PYTHON = (
    ROOT / ".venv" / "Scripts" / "python.exe"
    if os.name == "nt"
    else ROOT / ".venv" / "bin" / "python"
)
DIST = ROOT / "src-tauri" / "lunar-runtime"
WORK = ROOT / "src-tauri" / "target" / "lunar-pyinstaller"
ENTRY = ROOT / "scripts" / "lunar_solver_entry.py"
PACKAGES = ("skyfield", "numpy", "cv2", "PIL", "scipy", "PyInstaller")
SOLVER_NAME = "lunar_solver.exe" if os.name == "nt" else "lunar_solver"


def python_bin() -> Path:
    if VENV_PYTHON.exists():
        return VENV_PYTHON
    return Path(sys.executable)


def ensure_packages(python: Path) -> None:
    probe = subprocess.run(
        [str(python), "-c", "import " + ", ".join(PACKAGES)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if probe.returncode == 0:
        return
    subprocess.check_call(
        [
            str(python),
            "-m",
            "pip",
            "install",
            "skyfield",
            "numpy",
            "opencv-python-headless",
            "pillow",
            "scipy",
            "pyinstaller",
        ]
    )


def main() -> None:
    python = python_bin()
    ensure_packages(python)
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)
    subprocess.check_call(
        [
            str(python),
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            "--onedir",
            "--name",
            "lunar_solver",
            "--paths",
            str(ROOT),
            "--distpath",
            str(WORK / "dist"),
            "--workpath",
            str(WORK / "build"),
            "--specpath",
            str(WORK),
            "--collect-submodules",
            "lunar_solver",
            "--collect-all",
            "cv2",
            "--collect-all",
            "skyfield",
            "--collect-all",
            "scipy",
            "--hidden-import",
            "PIL",
            "--hidden-import",
            "numpy",
            "--hidden-import",
            "scipy",
            str(ENTRY),
        ],
        cwd=ROOT,
    )
    built = WORK / "dist" / "lunar_solver"
    binary = built / SOLVER_NAME
    if not binary.exists():
        raise SystemExit(f"Не собран решатель: {binary}")
    if DIST.exists():
        shutil.rmtree(DIST)
    shutil.copytree(built, DIST, symlinks=os.name != "nt")
    runtime = DIST / SOLVER_NAME
    if os.name != "nt":
        runtime.chmod(runtime.stat().st_mode | 0o111)
    print(f"Решатель Луны: {runtime}")


if __name__ == "__main__":
    main()
