"""Train the photo focus advisory model from grouped, real sharp/blurred photo triplets."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

import numpy as np

ROOT = Path(__file__).resolve().parent
SEED = 2718
FEATURES = ROOT / "scene-features.csv"


def features(image):
    gray = np.asarray(image.convert("L"), dtype=np.float32)
    h, w = gray.shape
    blocks = []
    for j in range(5):
        for i in range(5):
            y = (h - 48) * j // 4
            x = (w - 48) * i // 4
            tile = gray[y:y + 48, x:x + 48]
            center = tile[1:-1, 1:-1]
            dx = tile[1:-1, 2:] - center
            dy = tile[2:, 1:-1] - center
            lap = dx + dy + tile[1:-1, :-2] + tile[:-2, 1:-1] - 2 * center
            grad = np.abs(dx) + np.abs(dy)
            spread = np.std(center)
            blocks.append([np.log1p(np.abs(lap).mean()), np.log1p(grad.mean()),
                           np.log1p(np.sqrt(np.mean(lap * lap))),
                           np.log1p(spread), np.abs(lap).mean() / (1 + grad.mean()),
                           np.abs(np.abs(dx).mean() - np.abs(dy).mean()) / (1 + grad.mean())])
    return np.sort(blocks, axis=0)[[6, 12, 18, 23], :].ravel()


def extract(archive):
    from PIL import Image
    rows = []
    fingerprints = {}
    with zipfile.ZipFile(archive) as dataset:
        for name in sorted(dataset.namelist()):
            match = re.fullmatch(r"(\d+)_(.+)_([SFM])\.jpe?g", Path(name).name, re.I)
            if match:
                content = dataset.read(name)
                key = (int(match[1]), match[3].upper())
                digest = hashlib.sha256(content).digest()
                if key in fingerprints:
                    if fingerprints[key] != digest:
                        raise ValueError(f"Conflicting images for {key}")
                    continue
                fingerprints[key] = digest
                with Image.open(io.BytesIO(content)) as image:
                    values = features(image)
                rows.append([int(match[1]), match[3].upper(), *values])
    if len(rows) != 1050 or len({row[0] for row in rows}) != 350:
        raise ValueError("Expected the author's 350 complete scene triplets")
    with FEATURES.open("w", newline="", encoding="utf8") as out:
        writer = csv.writer(out)
        writer.writerow(["scene", "capture", *[f"f{i}" for i in range(24)]])
        writer.writerows(rows)


def evaluate(labels, predictions):
    tp = int(np.sum(predictions & (labels == 1)))
    fp = int(np.sum(predictions & (labels == 0)))
    fn = int(np.sum(~predictions & (labels == 1)))
    tn = int(np.sum(~predictions & (labels == 0)))
    return dict(tp=tp, fp=fp, fn=fn, tn=tn, accuracy=(tp + tn) / len(labels),
                blur_f1=2 * tp / (2 * tp + fp + fn), balanced_accuracy=(tp / (tp + fn) + tn / (tn + fp)) / 2)


def train():
    with FEATURES.open(encoding="utf8") as data:
        rows = list(csv.DictReader(data))
    scenes = sorted({int(row["scene"]) for row in rows},
                    key=lambda n: hashlib.sha256(f"{SEED}/{n}".encode()).hexdigest())
    groups = [scenes[:245], scenes[245:297], scenes[297:]]
    masks = [np.array([int(r["scene"]) in group for r in rows]) for group in groups]
    train_set, val, test = masks
    raw = np.array([[float(r[f"f{i}"]) for i in range(24)] for r in rows])
    y = np.array([float(r["capture"] != "S") for r in rows])
    mean = raw[train_set].mean(axis=0)
    scale = raw[train_set].std(axis=0).clip(1e-6)
    x = (raw - mean) / scale
    rng = np.random.default_rng(SEED)
    weights = [rng.normal(0, .18, (24, 16)), np.zeros(16), rng.normal(0, .18, 16), np.zeros(1)]
    m = [np.zeros_like(p) for p in weights]
    v = [np.zeros_like(p) for p in weights]
    step = 0

    def forward(batch):
        hidden = np.tanh(batch @ weights[0] + weights[1])
        return hidden, 1 / (1 + np.exp(-np.clip(hidden @ weights[2] + weights[3], -40, 40)))

    best_score = -1
    train_rows = np.flatnonzero(train_set)
    for epoch in range(180):
        for idx in np.array_split(rng.permutation(train_rows), 12):
            hidden, output = forward(x[idx])
            diff = (output - y[idx]) * np.where(y[idx] == 0, 1.5, .75) / len(idx)
            dh = diff[:, None] * weights[2] * (1 - hidden ** 2)
            gradients = [x[idx].T @ dh, dh.sum(axis=0), hidden.T @ diff, [diff.sum()]]
            step += 1
            for k, gradient in enumerate(gradients):
                g = np.asarray(gradient) + .0003 * weights[k]
                m[k] = .9 * m[k] + .1 * g
                v[k] = .999 * v[k] + .001 * g * g
                weights[k] -= .003 * (m[k] / (1 - .9 ** step)) / (np.sqrt(v[k] / (1 - .999 ** step)) + 1e-8)
        pval = forward(x[val])[1]
        score = evaluate(y[val], pval >= .5)["balanced_accuracy"]
        if score > best_score:
            best_score, best_epoch = score, epoch + 1
            best = [p.copy() for p in weights]
    weights = best
    prob = forward(x[test])[1]
    lap_feature = raw[:, 14]  # upper-quartile log RMS Laplacian
    thresholds = np.quantile(lap_feature[train_set], np.linspace(0, 1, 101))
    threshold = max(thresholds, key=lambda t: evaluate(y[val], lap_feature[val] <= t)["balanced_accuracy"])
    model = dict(name="evidence-focus-mlp-v1", mean=mean.tolist(), scale=scale.tolist(),
                 weights=[p.tolist() for p in weights])
    with (ROOT / "weights.json").open("w", encoding="utf8") as out:
        json.dump(model, out, separators=(",", ":"))
    metrics = dict(seed=SEED, scene_counts=[len(g) for g in groups], photo_counts=[int(s.sum()) for s in masks],
                   selected_epoch=best_epoch, validation_balanced_accuracy=best_score,
                   test_mlp=evaluate(y[test], prob >= .5), test_laplacian=evaluate(y[test], lap_feature[test] <= threshold),
                   test_uncertain=int(np.sum((prob > .25) & (prob < .75))))
    with (ROOT / "metrics.json").open("w", encoding="utf8") as out:
        json.dump(metrics, out, indent=2)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", help="Kwentar blur-dataset.zip; omit to use bundled measurements")
    args = parser.parse_args()
    if args.archive:
        extract(args.archive)
    train()
