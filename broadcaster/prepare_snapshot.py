"""Build a Vercel Sandbox snapshot from the checked-out worker and demo clip."""

import hashlib
import shutil
import subprocess
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIP = Path("broadcaster/media/host.mp4")


def main() -> None:
    vercel = shutil.which("vercel")
    if not vercel:
        raise SystemExit("Install the Vercel CLI and link the AcmeFans project first.")

    with (ROOT / CLIP).open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    name = f"acme-host-{uuid.uuid4().hex[:12]}"

    def sandbox(*args: str) -> None:
        subprocess.run([vercel, "sandbox", *args], cwd=ROOT, check=True)

    sandbox("create", "--name", name, "--timeout", "10m", "--vcpus", "2")
    try:
        # Copy only these inputs. Never send the checkout or its environment files.
        for path in (
            Path("broadcaster/requirements.txt"),
            Path("broadcaster/broadcast.py"),
            CLIP,
        ):
            sandbox("cp", path.as_posix(), f"{name}:/vercel/sandbox/{path.name}")
        sandbox(
            "exec",
            name,
            "--",
            "bash",
            "-lc",
            "set -eu; cd /vercel/sandbox; "
            f"echo '{digest}  host.mp4' | sha256sum --check; "
            "uv venv --python 3.12 .venv; "
            "uv pip install --no-cache -r requirements.txt; "
            ".venv/bin/python -c 'import broadcast'",
        )
        sandbox("snapshot", "--stop", name)
    except (subprocess.CalledProcessError, KeyboardInterrupt):
        subprocess.run([vercel, "sandbox", "stop", name], cwd=ROOT, check=False)
        raise


if __name__ == "__main__":
    main()
