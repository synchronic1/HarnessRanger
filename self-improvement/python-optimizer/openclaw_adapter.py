"""
OpenClaw / harness-ranger adapter for the Hermes self-evolution protocol.

This module bridges OpenClaw conventions (JSONL trajectories, .md prompt sections,
node:test constraint gates) to the DSPy + GEPA optimizer.
"""

from __future__ import annotations

import json
import re
import subprocess
import shutil
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

import yaml


@dataclass
class EvalExample:
    """A single training/evaluation example mined from trajectories."""

    artifact_id: str
    input_text: str
    expected_text: str
    source: str  # e.g. 'session', 'synthetic', 'golden'
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class Artifact:
    """An optimizable text artifact."""

    id: str
    kind: str
    name: str
    source_path: Path | None
    content: str
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class ConstraintResult:
    """Result of running the constraint gate."""

    passed: bool
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int


class OpenClawAdapter:
    """
    Reads harness-ranger artifacts and trajectories, runs the node:test gate,
    and writes evolved artifacts back to the output directory.
    """

    def __init__(self, workspace_dir: Path | str) -> None:
        self.workspace = Path(workspace_dir)
        self.session_dir = self.workspace / ".openclaw" / "sessions"
        self.trajectory_dir = self.workspace / ".evolution" / "trajectories"
        self.self_improvement_dir = self.workspace / "self-improvement"

    # ----------------------------------------------------------------------
    # Artifact discovery
    # ----------------------------------------------------------------------

    def load_prompt_sections(self) -> list[Artifact]:
        """Load all prompt-section .md files."""
        section_dir = self.session_dir / "prompt-sections"
        artifacts: list[Artifact] = []
        if not section_dir.exists():
            return artifacts

        for path in sorted(section_dir.glob("*.md")):
            raw = path.read_text(encoding="utf-8")
            metadata, content = self._parse_frontmatter(raw)
            name = metadata.get("name", path.stem)
            artifacts.append(
                Artifact(
                    id=f"prompt_section:{name}",
                    kind="prompt_section",
                    name=name,
                    source_path=path,
                    content=content,
                    metadata=metadata,
                )
            )
        return artifacts

    def load_negative_examples(self) -> list[Artifact]:
        """Load the negative-example registry as one jointly evaluated prompt section."""
        path = self.self_improvement_dir / "registry" / "negative-examples.json"
        if not path.exists():
            return []

        examples = json.loads(path.read_text(encoding="utf-8"))
        blocks = []
        for example in examples:
            blocks.append(
                f"## {example['name']}\n\n"
                f"Category: {example['category']}\n\n"
                f"DON'T:\n{example['bad']}\n\n"
                f"DO:\n{example['good']}\n\n"
                f"RATIONALE:\n{example['rationale']}"
            )
        return [Artifact(
            id="prompt_section:negative_examples",
            kind="prompt_section",
            name="negative_examples",
            source_path=path,
            content="\n\n".join(blocks),
            metadata={"example_count": len(examples)},
        )]

    # ----------------------------------------------------------------------
    # Trajectory mining
    # ----------------------------------------------------------------------

    def mine_sessions(
        self, artifact_id: str | None = None, max_files: int | None = None
    ) -> list[EvalExample]:
        """
        Read OpenClaw JSONL trajectories and convert them into EvalExamples.

        If artifact_id is provided, only examples that mention that artifact
        (by skill name or prompt section name) are returned.
        """
        if not self.trajectory_dir.exists():
            return []

        files = sorted(self.trajectory_dir.glob("*.jsonl"), reverse=True)
        if max_files:
            files = files[:max_files]

        examples: list[EvalExample] = []
        for file in files:
            for line in file.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    record = json.loads(line)
                except json.JSONDecodeError:
                    continue

                example = self._record_to_example(record)
                if example is None:
                    continue

                if artifact_id and not self._record_matches_artifact(record, artifact_id):
                    continue

                examples.append(example)

        return examples

    def _record_to_example(self, record: dict[str, Any]) -> EvalExample | None:
        """Convert a single JSONL record to an EvalExample, if possible."""
        record_type = record.get("type")
        data = record.get("data") if isinstance(record.get("data"), dict) else record
        if record_type == "evaluation_case":
            return EvalExample(
                artifact_id=str(data.get("artifactId", "")),
                input_text=str(data.get("inputText", "")),
                expected_text=str(data.get("expectedText", "")),
                source=str(data.get("source", "curated")),
                metadata=data.get("metadata") or {},
            )
        return None

    def _record_matches_artifact(self, record: dict[str, Any], artifact_id: str) -> bool:
        """Heuristic check whether a record is relevant to a given artifact."""
        data = record.get("data") if isinstance(record.get("data"), dict) else record
        if data.get("artifactId") == artifact_id:
            return True
        # Direct skill/tool match.
        record_tool = data.get("toolName") or data.get("tool")
        if record_tool and f"tool_description:{record_tool}" == artifact_id:
            return True

        # Active skill context match.
        active = data.get("activeSkill") or data.get("activeSkills")
        artifact_name = artifact_id.split(":", 1)[-1]
        if isinstance(active, list):
            if artifact_name in active:
                return True
        if isinstance(active, str) and active == artifact_name:
            return True

        return False

    # ----------------------------------------------------------------------
    # Constraint gate
    # ----------------------------------------------------------------------

    def run_test_suite(self, command: str = "npm test") -> ConstraintResult:
        """Run the JavaScript test suite as a hard constraint gate."""
        start = self._now_ms()
        cmd_parts = command.split()
        executable = shutil.which(cmd_parts[0])
        if executable is None and cmd_parts[0] == "npm":
            executable = shutil.which("npm.cmd")
        if executable is None:
            return ConstraintResult(False, -1, "", f"Executable not found: {cmd_parts[0]}", 0)
        cmd_parts[0] = executable
        if os.name == "nt" and executable.lower().endswith((".cmd", ".bat")):
            cmd_parts = [
                os.environ.get("COMSPEC", "cmd.exe"),
                "/d", "/s", "/c", Path(executable).name, *cmd_parts[1:],
            ]
        proc = subprocess.run(
            cmd_parts,
            cwd=self.workspace,
            capture_output=True,
            text=True,
            timeout=300,
        )
        duration = self._now_ms() - start
        return ConstraintResult(
            passed=proc.returncode == 0,
            exit_code=proc.returncode,
            stdout=proc.stdout,
            stderr=proc.stderr,
            duration_ms=duration,
        )

    # ----------------------------------------------------------------------
    # Utilities
    # ----------------------------------------------------------------------

    @staticmethod
    def _parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
        match = re.match(r"^---\n([\s\S]*?)\n---\n?([\s\S]*)$", text)
        if not match:
            return {}, text
        return yaml.safe_load(match.group(1)) or {}, match.group(2).strip()

    @staticmethod
    def _now_ms() -> int:
        import time

        return int(time.time() * 1000)

