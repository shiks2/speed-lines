import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
FRONTEND = ROOT / "frontend"


def _run(cmd: list[str], cwd: Path = ROOT) -> None:
    subprocess.run(cmd, cwd=cwd, check=True, shell=(sys.platform == "win32" and cmd[0] == "npm"))


def _ensure_frontend_built() -> None:
    if not (FRONTEND / "node_modules").exists():
        _run(["npm", "install"], cwd=FRONTEND)
    if not (FRONTEND / "dist").exists():
        _run(["npm", "run", "build"], cwd=FRONTEND)


def main() -> None:
    parser = argparse.ArgumentParser(description="Single launcher for Railway Seat Finder")
    parser.add_argument(
        "mode",
        nargs="?",
        default="web",
        choices=["web", "dev", "cli", "test", "setup"],
        help="web (default): build UI if needed & start server | dev: backend + Vite HMR | cli: CLI search | test: pytest | setup: install deps & build",
    )
    args = parser.parse_args()

    if args.mode == "setup":
        _run(["uv", "sync"])
        _run(["uv", "run", "playwright", "install", "firefox"])
        _run(["npm", "install"], cwd=FRONTEND)
        _run(["npm", "run", "build"], cwd=FRONTEND)
        return

    if args.mode == "cli":
        _run([sys.executable, "-m", "railway_seat_finder.main"])
        return

    if args.mode == "test":
        _run([sys.executable, "-m", "pytest", "-v"])
        return

    if args.mode == "web":
        _ensure_frontend_built()
        _run([sys.executable, "-m", "uvicorn", "railway_seat_finder.server:app", "--host", "127.0.0.1", "--port", "8000"])
        return

    if args.mode == "dev":
        if not (FRONTEND / "node_modules").exists():
            _run(["npm", "install"], cwd=FRONTEND)
        backend = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "railway_seat_finder.server:app", "--host", "127.0.0.1", "--port", "8000"],
            cwd=ROOT,
        )
        frontend = subprocess.Popen(["npm", "run", "dev"], cwd=FRONTEND, shell=(sys.platform == "win32"))
        try:
            backend.wait()
        except KeyboardInterrupt:
            pass
        finally:
            frontend.terminate()
            backend.terminate()


if __name__ == "__main__":
    main()
