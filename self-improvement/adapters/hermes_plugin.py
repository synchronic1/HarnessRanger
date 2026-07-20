"""Hermes adapter forwarding redacted lifecycle telemetry to harness-evolve."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any


def _emit(event: str, payload: dict[str, Any]) -> None:
    try:
        subprocess.run(
            [
                "harness-evolve",
                "hook",
                "--host",
                "hermes",
                "--event",
                event,
                "--workspace",
                str(Path.cwd()),
            ],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        # Telemetry must never interrupt Hermes execution.
        return


def _resolve(session_id: str) -> str | None:
    artifacts = os.environ.get("HARNESS_EVOLVE_ARTIFACTS", "")
    if not artifacts:
        return None
    workspace = os.environ.get("HARNESS_EVOLVE_WORKSPACE", str(Path.cwd()))
    contexts: list[str] = []
    for artifact in (item for item in artifacts.split(",") if item):
        try:
            result = subprocess.run(
                [
                    "harness-evolve", "resolve", "--host", "hermes",
                    "--artifact", artifact, "--session", session_id,
                    "--workspace", workspace, "--format", "content",
                ],
                text=True,
                capture_output=True,
                timeout=5,
                check=False,
            )
            if result.returncode == 0 and result.stdout.strip():
                contexts.append(result.stdout.strip())
        except (OSError, subprocess.SubprocessError):
            continue
    return "\n\n".join(contexts) or None


def pre_tool_call(**kwargs: Any) -> None:
    _emit("pre_tool_call", kwargs)


def post_tool_call(**kwargs: Any) -> None:
    _emit("post_tool_call", kwargs)


def post_llm_call(**kwargs: Any) -> None:
    _emit("post_llm_call", kwargs)


def pre_llm_call(**kwargs: Any) -> dict[str, str] | None:
    context = _resolve(str(kwargs.get("session_id", "")))
    _emit("pre_llm_call", kwargs)
    return {"context": context} if context else None


def post_approval_response(**kwargs: Any) -> None:
    _emit("post_approval_response", kwargs)


def on_session_end(**kwargs: Any) -> None:
    _emit("on_session_end", kwargs)
