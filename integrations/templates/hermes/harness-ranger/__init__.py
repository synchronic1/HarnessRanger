"""HarnessRanger Hermes plugin registration."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

_ROOT = Path(__file__).parent
_CLI = _ROOT / "bin" / "harness-evolve"


def _run(arguments: list[str], payload: dict[str, Any] | None = None) -> subprocess.CompletedProcess[str] | None:
    node = shutil.which("node")
    if not node:
        return None
    try:
        return subprocess.run(
            [node, str(_CLI), *arguments],
            input=json.dumps(payload) if payload is not None else None,
            text=True,
            capture_output=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _emit(event: str, payload: dict[str, Any]) -> None:
    _run(["hook", "--host", "hermes", "--event", event, "--workspace", str(Path.cwd())], payload)


def _observe(event: str):
    def handler(**kwargs: Any) -> None:
        _emit(event, kwargs)
    return handler


def _pre_llm_call(session_id: str = "", **kwargs: Any) -> dict[str, str] | None:
    _emit("pre_llm_call", {"session_id": session_id, **kwargs})
    artifacts = [item for item in os.environ.get("HARNESS_EVOLVE_ARTIFACTS", "").split(",") if item]
    contexts: list[str] = []
    for artifact in artifacts:
        result = _run([
            "resolve", "--host", "hermes", "--artifact", artifact,
            "--session", session_id, "--workspace", str(Path.cwd()), "--format", "content"
        ])
        if result and result.returncode == 0 and result.stdout.strip():
            contexts.append(result.stdout.strip())
    return {"context": "\n\n".join(contexts)} if contexts else None


def register(ctx: Any) -> None:
    ctx.register_hook("on_session_start", _observe("on_session_start"))
    ctx.register_hook("pre_tool_call", _observe("pre_tool_call"))
    ctx.register_hook("post_tool_call", _observe("post_tool_call"))
    ctx.register_hook("pre_llm_call", _pre_llm_call)
    ctx.register_hook("post_llm_call", _observe("post_llm_call"))
    ctx.register_hook("on_session_end", _observe("on_session_end"))
    skill = _ROOT / "skills" / "harness-evolve" / "SKILL.md"
    if skill.exists():
        ctx.register_skill("harness-evolve", skill)
