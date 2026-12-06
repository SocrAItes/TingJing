"""CPU behavior-cloning baseline: a shared linear ranker over legal actions."""

import argparse
from collections import Counter
import json
from pathlib import Path

import numpy as np

from dataset import digest, VISIBLE_FIELDS
from environment import ENVIRONMENT_VERSION
from reference import ENGINE_VERSION, RULESET_ID


FEATURE_VERSION = 1
ACTION_TYPES = ("pass", "hu", "discard", "chow", "pong", "meldedKong", "concealedKong", "addedKong")
FEATURE_SIZE = 134


def action_features(observation):
    """Only public/own information enters the model; no outcome or source IDs."""
    if observation.get("observationVersion") != 1:
        raise ValueError("unsupported observation version")
    hand = observation["concealedHand"]
    seat = observation["player"]
    visible = hand.copy()
    for discards in observation["discards"]:
        for tile in discards:
            visible[tile] += 1
    for melds in observation["melds"]:
        for meld in melds:
            for tile in meld.get("tiles") or []:
                visible[tile] += 1
    context = [len(observation["melds"][seat]) / 4,
               sum(count >= 2 for count in hand) / 7, sum(count > 0 for count in hand) / 14,
               observation["remainingWallCounts"][seat] / 21,
               sum(observation["remainingWallCounts"]) / 84]
    context += [float(observation["phase"] == phase) for phase in ("draw", "discard", "respond", "robKong")]
    pending_tile = (observation["pending"] or {}).get("tile")
    rows = []
    for action in observation["legalActions"]:
        kind = action["type"]
        onehot = [float(kind == name) for name in ACTION_TYPES]
        tile = action.get("tile", action.get("tiles", [None, None])[1])
        features = onehot + [float(tile == candidate) for candidate in range(34)]
        local = [0.0] * 5
        detail = [0.0] * 12
        chow = [0.0] * 3
        if tile is not None:
            for index, offset in enumerate((-2, -1, 0, 1, 2)):
                other = tile + offset
                if offset == 0 or (tile < 27 and 0 <= other < 27 and other // 9 == tile // 9):
                    local[index] = hand[other] / 4
            detail = [float(hand[tile] == 1), float(hand[tile] == 2), float(hand[tile] >= 3),
                      float(tile >= 27), float(tile < 27 and tile % 9 in (0, 8)),
                      float(tile == observation["drawnTile"]), max(0, 4 - visible[tile]) / 4,
                      (tile % 9) / 8 if tile < 27 else 0,
                      float(tile == pending_tile), float(tile < 9), float(9 <= tile < 18), float(18 <= tile < 27)]
            if kind == "chow":
                chow = [hand[other] / 4 for other in action["tiles"]]
        features += local + detail + chow + [flag * value for flag in onehot for value in context]
        rows.append(features)
    return np.asarray(rows, dtype=np.float32).reshape(-1, FEATURE_SIZE)


def read_split(path, manifest, split):
    rows = []
    with Path(path).open() as stream:
        for line in stream:
            row = json.loads(line)
            if (row["schemaVersion"] != 1 or row["rulesetId"] != RULESET_ID
                    or row["environmentVersion"] != ENVIRONMENT_VERSION or row["engineVersion"] != ENGINE_VERSION
                    or row["observationVersion"] != 1 or row["source"] != manifest["source"]
                    or row["split"] != split or manifest["groups"].get(row["groupId"]) != split):
                raise ValueError("incompatible dataset provenance/split")
            if set(row["observation"]) != set(VISIBLE_FIELDS):
                raise ValueError("unexpected fields in training observation")
            label = json.dumps(row["action"], sort_keys=True)
            if label not in [json.dumps(action, sort_keys=True) for action in row["observation"]["legalActions"]]:
                raise ValueError("illegal training label")
            if len(row["observation"]["legalActions"]) < 2:
                raise ValueError("forced decisions must not inflate baseline accuracy")
            rows.append(row)
    if not rows:
        raise ValueError("empty " + split + " split")
    return rows


def pack_rows(rows):
    maximum = max(len(row["observation"]["legalActions"]) for row in rows)
    features = np.zeros((len(rows), maximum, FEATURE_SIZE), dtype=np.float32)
    mask = np.zeros((len(rows), maximum), dtype=bool)
    targets = np.empty(len(rows), dtype=np.int64)
    for index, row in enumerate(rows):
        choices = row["observation"]["legalActions"]
        features[index, :len(choices)] = action_features(row["observation"])
        mask[index, :len(choices)] = True
        targets[index] = choices.index(row["action"])
    return features, mask, targets


def probabilities(weights, features, mask):
    logits = np.einsum("bad,d->ba", features, weights)
    logits[~mask] = -np.inf
    logits -= logits.max(axis=1, keepdims=True)
    values = np.exp(logits)
    return values / values.sum(axis=1, keepdims=True)


def metrics(weights, packed, rows):
    features, mask, targets = packed
    correct = Counter()
    totals = Counter()
    hits, losses = 0, []
    for start in range(0, len(rows), 512):
        stop = min(len(rows), start + 512)
        probs = probabilities(weights, features[start:stop], mask[start:stop])
        predicted = probs.argmax(axis=1)
        labels = targets[start:stop]
        hits += int((predicted == labels).sum())
        losses.extend((-np.log(np.maximum(probs[np.arange(stop - start), labels], 1e-12))).tolist())
        for offset, prediction in enumerate(predicted):
            kind = rows[start + offset]["action"]["type"]
            totals[kind] += 1
            correct[kind] += int(prediction == labels[offset])
    return dict(samples=len(rows), accuracy=hits / len(rows), crossEntropy=float(np.mean(losses)),
                byAction={kind: dict(samples=count, accuracy=correct[kind] / count) for kind, count in totals.items()},
                uniformLegalAccuracy=float(np.mean(1 / mask.sum(axis=1))))


def train(dataset_directory, model_path, epochs=20, learning_rate=0.02, batch_size=128, seed=20261104):
    if epochs < 1 or batch_size < 1 or not np.isfinite(learning_rate) or learning_rate <= 0:
        raise ValueError("positive epochs/batch size/learning rate required")
    directory, model_path = Path(dataset_directory), Path(model_path)
    manifest_path = directory / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    for key, expected in (("schemaVersion", 1), ("rulesetId", RULESET_ID),
                          ("environmentVersion", ENVIRONMENT_VERSION), ("engineVersion", ENGINE_VERSION),
                          ("observationVersion", 1)):
        if manifest.get(key) != expected:
            raise ValueError("incompatible dataset manifest: " + key)
    for name in ("train.jsonl", "validation.jsonl"):
        if digest(directory / name) != manifest["files"][name]:
            raise ValueError("dataset checksum mismatch: " + name)
    training = read_split(directory / "train.jsonl", manifest, "train")
    validation = read_split(directory / "validation.jsonl", manifest, "validation")
    train_groups = {row["groupId"] for row in training}
    validation_groups = {row["groupId"] for row in validation}
    if train_groups & validation_groups:
        raise ValueError("training/validation group leakage")
    train_pack, validation_pack = pack_rows(training), pack_rows(validation)
    weights = np.zeros(FEATURE_SIZE, dtype=np.float32)
    best = weights.copy()
    best_loss, best_epoch = float("inf"), 0
    first_moment, second_moment = weights.copy(), weights.copy()
    rng = np.random.default_rng(seed)
    updates, history = 0, []
    for epoch in range(epochs):
        order = rng.permutation(len(training))
        for start in range(0, len(order), batch_size):
            indices = order[start:start + batch_size]
            features, mask, labels = (array[indices] for array in train_pack)
            residual = probabilities(weights, features, mask)
            residual[np.arange(len(indices)), labels] -= 1
            gradient = np.einsum("ba,bad->d", residual, features) / len(indices) + 1e-4 * weights
            updates += 1
            first_moment = 0.9 * first_moment + 0.1 * gradient
            second_moment = 0.999 * second_moment + 0.001 * gradient * gradient
            weights -= learning_rate * (first_moment / (1 - 0.9**updates)) / (np.sqrt(second_moment / (1 - 0.999**updates)) + 1e-8)
        score = metrics(weights, validation_pack, validation)
        history.append(dict(epoch=epoch + 1, validation=score))
        print("epoch {}: val accuracy={:.4f}, CE={:.4f}".format(epoch + 1, score["accuracy"], score["crossEntropy"]), flush=True)
        if score["crossEntropy"] < best_loss:
            best_loss, best_epoch, best = score["crossEntropy"], epoch + 1, weights.copy()
    report = dict(schemaVersion=1, featureVersion=FEATURE_VERSION, featureSize=FEATURE_SIZE,
                  modelType="legal-action-linear-ranker", rulesetId=RULESET_ID,
                  environmentVersion=ENVIRONMENT_VERSION, engineVersion=ENGINE_VERSION,
                  datasetManifestSha256=digest(manifest_path), source=manifest["source"], numpyVersion=np.__version__,
                  config=dict(epochs=epochs, learningRate=learning_rate, batchSize=batch_size, seed=seed),
                  trainGroups=sorted(train_groups), validationGroups=sorted(validation_groups),
                  bestEpoch=best_epoch, training=metrics(best, train_pack, training),
                  validation=metrics(best, validation_pack, validation), history=history)
    if not np.isfinite(best).all():
        raise ValueError("training produced non-finite weights")
    model_path.with_suffix(".dataset.json").write_bytes(manifest_path.read_bytes())
    partial = model_path.with_suffix(model_path.suffix + ".partial")
    with partial.open("wb") as output:
        np.savez_compressed(output, weights=best, metadata=np.asarray(json.dumps(report)))
    partial.replace(model_path)
    model_path.with_suffix(".report.json").write_text(json.dumps(report, indent=2) + "\n")
    return report


def load_model(path):
    with np.load(path, allow_pickle=False) as archive:
        weights = archive["weights"].copy()
        metadata = json.loads(str(archive["metadata"]))
    if (metadata.get("schemaVersion") != 1 or metadata.get("featureVersion") != FEATURE_VERSION
            or metadata.get("featureSize") != FEATURE_SIZE or metadata.get("modelType") != "legal-action-linear-ranker"
            or metadata.get("rulesetId") != RULESET_ID or metadata.get("environmentVersion") != ENVIRONMENT_VERSION
            or metadata.get("engineVersion") != ENGINE_VERSION or weights.shape != (FEATURE_SIZE,)
            or not np.isfinite(weights).all()):
        raise ValueError("incompatible/invalid supervised model")
    return weights, metadata


def load_policy(path):
    weights, _ = load_model(path)

    def choose(observation):
        scores = action_features(observation) @ weights
        return observation["legalActions"][int(scores.argmax())]

    return choose


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--seed", type=int, default=20261104)
    args = parser.parse_args()
    try:
        report = train(args.dataset, args.out, epochs=args.epochs, seed=args.seed)
    except (ValueError, KeyError, OSError) as error:
        parser.exit(1, "supervised: {}\n".format(error))
    print(json.dumps(dict(bestEpoch=report["bestEpoch"], training=report["training"], validation=report["validation"])))


if __name__ == "__main__":
    main()
