"""Replay held-out JPEGs through the deployed Node decoder and neural model."""
import json
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
import hashlib

ROOT = Path(__file__).resolve().parent
ids = sorted(range(350), key=lambda n: hashlib.sha256(f"2718/{n}".encode()).hexdigest())[297:]
with zipfile.ZipFile(sys.argv[1]) as archive, tempfile.TemporaryDirectory() as directory:
    seen = set()
    for entry in archive.namelist():
        name = Path(entry).name
        match = re.fullmatch(r"(\d+)_(.+)_([SFM])\.jpe?g", name, re.I)
        if match and int(match[1]) in ids and name not in seen:
            seen.add(name)
            (Path(directory) / name).write_bytes(archive.read(entry))
    if len(seen) != 159:
        raise ValueError("Expected 159 unique held-out photographs")
    code = """
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assessPhoto } from './assess.mjs';
const dir=process.argv[1];
const metrics={samples:0,tp:0,fp:0,tn:0,fn:0,uncertain:0,unreadable:0};
for (const name of readdirSync(dir)){
  const quality=assessPhoto(readFileSync(join(dir,name)),'image/jpeg');
  metrics.samples++;
  if(!quality){metrics.unreadable++;continue;}
  if(quality.label==='uncertain')metrics.uncertain++;
  const blur=!/_S\\.jpe?g$/i.test(name);
  const positive=quality.score>=.5;
  metrics[blur?(positive?'tp':'fn'):(positive?'fp':'tn')]++;
}
console.log(JSON.stringify(metrics));
"""
    output = subprocess.check_output(["node", "--input-type=module", "-e", code, directory], cwd=ROOT)
    metrics = json.loads(output)
    (ROOT / "runtime-metrics.json").write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf8")
    print(metrics)
