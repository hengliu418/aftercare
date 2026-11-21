"""Build the portable source distribution; include only the two production dependencies."""
import json
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]).resolve()
directories = ["docs", "evaluation", "examples", "fixtures", "knowledge", "public", "scripts", "tests", "vision"]
top = ["README.md", "package.json", "package-lock.json", ".env.example", ".gitignore", ".dockerignore",
       "Dockerfile", "Caddyfile", "compose.yaml", "server.mjs", "workflow.mjs", "store.mjs", "agent.mjs"]
files = [root / name for name in top]
dependencies = json.loads((root / "package.json").read_text(encoding="utf8"))["dependencies"]
for directory in [*directories, *("node_modules/" + name for name in dependencies)]:
    base = root / directory
    if not base.is_dir():
        raise FileNotFoundError(base)
    files.extend(p for p in sorted(base.rglob("*")) if p.is_file() and "__pycache__" not in p.parts)
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
    for file in files:
        archive.write(file, Path("aftercare") / file.relative_to(root))
print(f"{target} · {len(files)} files · {target.stat().st_size:,} bytes")
