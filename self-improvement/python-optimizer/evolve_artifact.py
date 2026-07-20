"""Generate an artifact candidate with DSPy GEPA and a curated dataset."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any


def _normalize(value: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", value.lower()))


def _load_dataset(path: Path, artifact_id: str) -> list[dict[str, Any]]:
    examples: list[dict[str, Any]] = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        record = json.loads(line)
        if record.get("artifactId") not in (None, artifact_id):
            continue
        if not isinstance(record.get("inputText"), str) or not isinstance(record.get("expectedText"), str):
            raise ValueError(f"Dataset line {number} requires inputText and expectedText")
        serialized = json.dumps(record)
        if len(record["inputText"]) > 2000 or len(record["expectedText"]) > 2000:
            raise ValueError(f"Dataset line {number} exceeds the redacted excerpt limit")
        if re.search(
            r"bearer\s+[a-z0-9._~+/=-]+|sk-[a-z0-9_-]{12,}|"
            r"(?:api[_-]?key|password|secret)\s*[:=]\s*\S+",
            serialized,
            re.IGNORECASE,
        ):
            raise ValueError(f"Dataset line {number} contains credential-shaped material")
        examples.append(record)
    return examples


def optimize_text(
    baseline: str,
    examples: list[dict[str, Any]],
    model: str,
    budget: str = "light",
) -> tuple[str, dict[str, Any]]:
    if len(examples) < 3:
        raise ValueError("GEPA requires at least three curated examples")
    try:
        import dspy
    except ImportError as err:
        raise RuntimeError("DSPy/GEPA is not installed; install requirements.lock") from err

    dspy.configure(lm=dspy.LM(model))
    signature = dspy.Signature("task -> response", instructions=baseline)
    student = dspy.Predict(signature)
    split = max(1, int(len(examples) * 0.75))
    if split >= len(examples):
        split = len(examples) - 1

    def to_example(item: dict[str, Any]):
        return dspy.Example(
            task=item["inputText"],
            expected=item["expectedText"],
            feedback=(item.get("metadata") or {}).get("feedback", "Match the expected behavior exactly."),
        ).with_inputs("task")

    dataset = [to_example(item) for item in examples]

    def metric(example, prediction, trace=None, pred_name=None, pred_trace=None):
        del trace, pred_name, pred_trace
        actual = _normalize(str(getattr(prediction, "response", "")))
        expected = _normalize(str(example.expected))
        score = 1.0 if actual == expected else 0.0
        feedback = "Behavior matched the expected result." if score else (
            f"Behavior mismatch. Expected: {example.expected}. "
            f"Observed: {getattr(prediction, 'response', '')}. {example.feedback}"
        )
        return dspy.Prediction(score=score, feedback=feedback)

    optimizer = dspy.GEPA(metric=metric, auto=budget, track_stats=True)
    optimized = optimizer.compile(student, trainset=dataset[:split], valset=dataset[split:])
    evolved = optimized.signature.instructions
    if not isinstance(evolved, str) or not evolved.strip() or evolved.strip() == baseline.strip():
        raise RuntimeError("GEPA did not produce a distinct artifact candidate")
    details = getattr(optimized, "detailed_results", None)
    metrics = {
        "baselineTokens": len(baseline.split()),
        "evolvedTokens": len(evolved.split()),
        "trainingExamples": split,
        "validationExamples": len(examples) - split,
        "optimizer": "dspy.GEPA",
        "model": model,
        "budget": budget,
        "trackedCandidates": len(getattr(details, "candidates", []) or []),
    }
    return evolved, metrics


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate an evidence-gated artifact candidate with DSPy GEPA")
    parser.add_argument("--artifact", required=True)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--model", required=True)
    parser.add_argument("--budget", choices=["light", "medium", "heavy"], default="light")
    parser.add_argument("--result-json", required=True, type=Path)
    args = parser.parse_args()

    try:
        baseline = args.source.read_text(encoding="utf-8")
        examples = _load_dataset(args.dataset, args.artifact)
        evolved, metrics = optimize_text(baseline, examples, args.model, args.budget)
        result = {
            "artifactId": args.artifact,
            "sourceHash": hashlib.sha256(baseline.encode("utf-8")).hexdigest(),
            "datasetHash": hashlib.sha256(args.dataset.read_bytes()).hexdigest(),
            "content": evolved,
            "metrics": metrics,
        }
        args.result_json.parent.mkdir(parents=True, exist_ok=True)
        args.result_json.write_text(json.dumps(result, indent=2), encoding="utf-8")
        return 0
    except Exception as err:
        print(f"[optimizer] {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
