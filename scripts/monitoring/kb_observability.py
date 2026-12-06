"""Privacy-safe WhatsApp response timing for the Token Gatekeeper control plane."""

from __future__ import annotations

import json
import os
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

_context = threading.local()
_write_lock = threading.Lock()
_metrics_path = os.environ.get(
    "KB_WA_METRICS_PATH",
    "/var/lib/token-gatekeeper/monitoring/wa-responses.jsonl",
)
_cleaned_on: str | None = None


def daily_metrics_path(now: float | None = None) -> Path:
    base = Path(_metrics_path)
    stamp = datetime.fromtimestamp(now or time.time(), timezone.utc).strftime("%Y%m%d")
    return base.with_name(f"{base.stem}-{stamp}{base.suffix}")


def prune_old_metrics(directory: str, base_name: str, today: str) -> None:
    global _cleaned_on
    if _cleaned_on == today:
        return
    _cleaned_on = today
    current_day = datetime.strptime(today, "%Y%m%d").replace(tzinfo=timezone.utc).date()
    for path in Path(directory).glob(f"{base_name}-*.jsonl*"):
        suffix = path.name.removeprefix(base_name + "-").split(".", 1)[0]
        try:
            file_day = datetime.strptime(suffix, "%Y%m%d").date()
            if current_day - file_day > timedelta(days=7):
                path.unlink(missing_ok=True)
        except ValueError:
            continue


def start_wa_turn(message_kind: str) -> dict[str, Any]:
    context: dict[str, Any] = {
        "trace_id": uuid.uuid4().hex[:12],
        "started_at": time.time(),
        "started_monotonic": time.monotonic(),
        "kind": message_kind if message_kind in {"text", "receipt", "voice", "media"} else "media",
        "stages": {},
        "send_count": 0,
        "failed_stages": [],
    }
    _context.current = context
    return context


def record_stage(name: str, duration_ms: float, success: bool | None = None) -> None:
    context = getattr(_context, "current", None)
    if not context or name not in {"karaya_api", "llm", "whatsapp_send", "wa_poll_wait"}:
        return

    safe_duration = max(0.0, round(float(duration_ms), 1))
    context["stages"].setdefault(name, []).append(safe_duration)
    if name == "whatsapp_send" and success:
        context["send_count"] += 1
    if success is False:
        context["failed_stages"].append(name)


def finish_wa_turn(status: str) -> None:
    context = getattr(_context, "current", None)
    _context.current = None
    if not context:
        return

    event = {
        "event": "wa_reply_timing",
        "at": round(time.time(), 3),
        "trace_id": context["trace_id"],
        "kind": context["kind"],
        "status": status if status in {"sent", "no_reply", "error"} else "error",
        "total_ms": round((time.monotonic() - context["started_monotonic"]) * 1000, 1),
        "stages": {
            name: round(sum(values), 1)
            for name, values in context["stages"].items()
        },
        "failed_stages": context["failed_stages"],
    }
    line = json.dumps(event, separators=(",", ":"), ensure_ascii=True)

    try:
        directory = os.path.dirname(_metrics_path)
        daily_path = daily_metrics_path(event["at"])
        os.makedirs(directory, mode=0o750, exist_ok=True)
        with _write_lock:
            today = datetime.fromtimestamp(event["at"], timezone.utc).strftime("%Y%m%d")
            prune_old_metrics(directory, Path(_metrics_path).stem, today)
            if daily_path.exists() and daily_path.stat().st_size > 10_000_000:
                rotated = str(daily_path) + ".1"
                try:
                    os.remove(rotated)
                except FileNotFoundError:
                    pass
                os.replace(daily_path, rotated)
            fd = os.open(daily_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o640)
            with os.fdopen(fd, "a", encoding="utf-8") as stream:
                stream.write(line + "\n")
    except Exception:
        pass

    print(line, file=sys.stderr, flush=True)
