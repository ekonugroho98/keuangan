#!/usr/bin/env python3
"""Free, dependency-free production checks for Keluarga Berkembang."""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

API_READY_URL = os.environ.get("KB_MONITOR_API_READY_URL", "https://karaya-api-v1.vercel.app/v1/ready")
WEB_URL = os.environ.get("KB_MONITOR_WEB_URL", "https://kelola.keluargaberkembang.com")
STATE_PATH = Path(os.environ.get("KB_MONITOR_STATE_PATH", "/var/lib/token-gatekeeper/monitoring/state.json"))
METRICS_PATH = Path(os.environ.get("KB_WA_METRICS_PATH", "/var/lib/token-gatekeeper/monitoring/wa-responses.jsonl"))
TENANTS_PATH = Path(os.environ.get("KB_TENANTS_DIR", "/var/lib/token-gatekeeper/tenants"))
CHECK_INTERVAL_SECONDS = 120
FAILURES_BEFORE_ALERT = 3
WA_LATENCY_BUDGET_MS = {"text": 30_000, "voice": 60_000, "receipt": 90_000, "media": 60_000}


def http_get(url: str, timeout: float = 8.0) -> tuple[int, float, Any]:
    request = urllib.request.Request(url, headers={"User-Agent": "KB-Monitor/1.0", "Accept": "application/json"})
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read(32_768)
            status = response.status
    except urllib.error.HTTPError as error:
        raw = error.read(32_768)
        status = error.code
    duration_ms = round((time.monotonic() - started) * 1000, 1)
    try:
        payload = json.loads(raw.decode("utf-8")) if raw else None
    except (UnicodeDecodeError, json.JSONDecodeError):
        payload = None
    return status, duration_ms, payload


def service_state(name: str) -> bool:
    try:
        result = subprocess.run(
            ["/usr/bin/systemctl", "is-active", "--quiet", name],
            check=False,
            timeout=4,
        )
        return result.returncode == 0
    except Exception:
        return False


def check_bridges() -> tuple[dict[str, Any], list[tuple[str, str]]]:
    paired_sessions = 0
    connected_sessions = 0
    total_queue = 0
    inbound_delays: list[float] = []
    send_durations: list[float] = []
    issues: list[tuple[str, str]] = []

    for creds_path in glob.glob(str(TENANTS_PATH / "*" / "wa" / "session" / "creds.json")):
        try:
            credentials = json.loads(Path(creds_path).read_text("utf-8"))
            if not (credentials.get("me") or {}).get("id"):
                continue
            paired_sessions += 1
            wa_dir = Path(creds_path).parents[1]
            port_path = wa_dir / "bridge_port"
            if not port_path.exists():
                issues.append(("wa_bridge", "paired WhatsApp bridge has no active port"))
                continue
            port = int(port_path.read_text("utf-8").strip())
            status, duration, payload = http_get(f"http://127.0.0.1:{port}/health", timeout=2.5)
            if status != 200 or not isinstance(payload, dict):
                issues.append(("wa_bridge", "WhatsApp bridge health request failed"))
                continue
            if payload.get("status") == "connected":
                connected_sessions += 1
            else:
                issues.append(("wa_bridge", "a paired WhatsApp bridge is disconnected"))
            total_queue += int(payload.get("queueLength") or 0)
            for field, collection in (("lastInboundDelayMs", inbound_delays), ("lastSendDurationMs", send_durations)):
                value = payload.get(field)
                if isinstance(value, (int, float)):
                    collection.append(float(value))
                    if value > 10_000:
                        label = "WhatsApp inbound delivery" if field == "lastInboundDelayMs" else "WhatsApp send"
                        issues.append((f"{field}", f"{label} took over 10 seconds"))
            if int(payload.get("queueLength") or 0) >= 20:
                issues.append(("wa_queue", "WhatsApp inbound queue reached 20 messages"))
        except Exception:
            issues.append(("wa_bridge", "could not inspect a paired WhatsApp bridge"))

    expected = os.environ.get("KB_MONITOR_WA_EXPECTED", "1").strip().lower() not in {"0", "false", "no"}
    if expected and paired_sessions == 0:
        issues.append(("wa_bridge", "no paired WhatsApp session was found"))

    result = {
        "paired": paired_sessions,
        "connected": connected_sessions,
        "queue_length": total_queue,
        "max_inbound_delay_ms": max(inbound_delays) if inbound_delays else None,
        "max_send_duration_ms": max(send_durations) if send_durations else None,
    }
    return result, issues


def recent_wa_metrics(now: float) -> tuple[dict[str, Any], list[tuple[str, str]]]:
    events: deque[dict[str, Any]] = deque(maxlen=20_000)
    candidates: list[Path] = []
    for offset in range(2):
        day = datetime.fromtimestamp(now, timezone.utc).date() - timedelta(days=offset)
        daily_path = METRICS_PATH.with_name(f"{METRICS_PATH.stem}-{day.strftime('%Y%m%d')}{METRICS_PATH.suffix}")
        candidates.extend((daily_path.with_name(daily_path.name + ".1"), daily_path))
    for path in candidates:
        try:
            with path.open("r", encoding="utf-8") as stream:
                for line in stream:
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if event.get("event") == "wa_reply_timing" and now - float(event.get("at") or 0) <= 900:
                        events.append(event)
        except FileNotFoundError:
            pass
        except Exception:
            continue

    durations: dict[str, list[float]] = defaultdict(list)
    poll_waits: list[float] = []
    failed = 0
    no_reply = 0
    for event in events:
        kind = str(event.get("kind") or "media")
        status = event.get("status")
        if status == "sent":
            durations[kind].append(float(event.get("total_ms") or 0))
            poll_wait = (event.get("stages") or {}).get("wa_poll_wait")
            if isinstance(poll_wait, (int, float)):
                poll_waits.append(float(poll_wait))
        elif status == "error":
            failed += 1
        elif status == "no_reply":
            no_reply += 1

    p95: dict[str, float] = {}
    issues: list[tuple[str, str]] = []
    for kind, values in durations.items():
        if len(values) < 5:
            continue
        ordered = sorted(values)
        value = round(ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)], 1)
        p95[kind] = value
        if value > WA_LATENCY_BUDGET_MS.get(kind, 60_000):
            issues.append((f"wa_p95_{kind}", f"WhatsApp {kind} reply p95 exceeded its latency budget"))

    if failed >= 3:
        issues.append(("wa_turn_errors", "at least 3 WhatsApp processing errors occurred in 15 minutes"))
    if no_reply >= 3:
        issues.append(("wa_no_reply", "at least 3 addressed WhatsApp messages produced no reply in 15 minutes"))

    poll_wait_p95 = None
    if len(poll_waits) >= 5:
        ordered_waits = sorted(poll_waits)
        poll_wait_p95 = round(ordered_waits[max(0, math.ceil(0.95 * len(ordered_waits)) - 1)], 1)
        if poll_wait_p95 > 10_000:
            issues.append(("wa_queue_wait", "WhatsApp processing queue wait p95 exceeded 10 seconds"))

    return {
        "messages_15m": len(events),
        "reply_p95_ms": p95,
        "queue_wait_p95_ms": poll_wait_p95,
        "errors_15m": failed,
        "no_reply_15m": no_reply,
    }, issues


def weekly_wa_report(now: float) -> dict[str, Any]:
    by_kind: dict[str, list[float]] = defaultdict(list)
    stages: dict[str, list[float]] = defaultdict(list)
    counts: dict[str, dict[str, int]] = defaultdict(lambda: {"sent": 0, "no_reply": 0, "error": 0})
    start_at = now - 7 * 24 * 60 * 60

    for offset in range(7):
        day = datetime.fromtimestamp(now, timezone.utc).date() - timedelta(days=offset)
        daily_path = METRICS_PATH.with_name(f"{METRICS_PATH.stem}-{day.strftime('%Y%m%d')}{METRICS_PATH.suffix}")
        for path in (daily_path.with_name(daily_path.name + ".1"), daily_path):
            try:
                with path.open("r", encoding="utf-8") as stream:
                    for line in stream:
                        try:
                            event = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        if float(event.get("at") or 0) < start_at:
                            continue
                        kind = str(event.get("kind") or "media")
                        status = str(event.get("status") or "error")
                        counts[kind][status] = counts[kind].get(status, 0) + 1
                        if status == "sent":
                            by_kind[kind].append(float(event.get("total_ms") or 0))
                            for stage, value in (event.get("stages") or {}).items():
                                if isinstance(value, (int, float)):
                                    stages[stage].append(float(value))
            except FileNotFoundError:
                pass

    def percentiles(values: list[float]) -> dict[str, float] | None:
        if not values:
            return None
        ordered = sorted(values)
        return {
            "p50_ms": round(ordered[max(0, math.ceil(0.50 * len(ordered)) - 1)], 1),
            "p95_ms": round(ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)], 1),
        }

    return {
        "window_days": 7,
        "by_message_type": {
            kind: {"counts": counts[kind], **(percentiles(by_kind.get(kind, [])) or {})}
            for kind in sorted(set(counts) | set(by_kind))
        },
        "by_stage": {stage: percentiles(values) for stage, values in sorted(stages.items())},
    }


def collect() -> tuple[dict[str, Any], list[tuple[str, str]]]:
    results: dict[str, Any] = {}
    issues: list[tuple[str, str]] = []

    for name, service in (
        ("gatekeeper_api", "token-gatekeeper.service"),
        ("gatekeeper_backend", "token-gatekeeper-backend.service"),
        ("reverse_proxy", "caddy.service"),
        ("host_monitor", "beszel.service"),
    ):
        active = service_state(service)
        results[name] = {"ok": active}
        if not active:
            issues.append((name, f"{service} is not active"))

    for name, url in (("web", WEB_URL), ("api_ready", API_READY_URL)):
        status, duration, payload = http_get(url)
        ok = status == 200
        if name == "api_ready":
            ok = ok and isinstance(payload, dict) and payload.get("status") == "ready" and payload.get("db") == "ok"
        results[name] = {"ok": bool(ok), "http_status": status, "latency_ms": duration}
        if name == "api_ready" and isinstance(payload, dict):
            results[name]["db_latency_ms"] = payload.get("db_latency_ms")
            if payload.get("db_latency_ms") and payload["db_latency_ms"] > 1_000:
                issues.append(("api_db_slow", "database readiness query exceeded 1 second"))
        if not ok:
            issues.append((name, f"{name} returned HTTP {status} or an unhealthy response"))
        elif duration > 3_000:
            issues.append((f"{name}_slow", f"{name} response exceeded 3 seconds"))

    bridges, bridge_issues = check_bridges()
    results["whatsapp_bridges"] = bridges
    issues.extend(bridge_issues)

    wa_metrics, metric_issues = recent_wa_metrics(time.time())
    results["whatsapp_latency"] = wa_metrics
    issues.extend(metric_issues)

    return results, issues


def read_state() -> dict[str, Any]:
    try:
        return json.loads(STATE_PATH.read_text("utf-8"))
    except Exception:
        return {"failures": {}, "active": []}


def write_state(state: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True, mode=0o750)
    temporary = STATE_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, separators=(",", ":")), "utf-8")
    os.chmod(temporary, 0o640)
    os.replace(temporary, STATE_PATH)


def send_telegram(message: str) -> bool:
    token = os.environ.get("KB_TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("KB_MONITOR_TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        print(json.dumps({"event": "monitor_alert_unconfigured", "message": message}), file=sys.stderr, flush=True)
        return False

    url = f"https://api.telegram.org/bot{token}/sendMessage"
    body = urllib.parse.urlencode({"chat_id": chat_id, "text": message, "disable_web_page_preview": "true"}).encode()
    request = urllib.request.Request(url, data=body, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            return response.status == 200
    except Exception:
        print(json.dumps({"event": "monitor_alert_delivery_failed"}), file=sys.stderr, flush=True)
        return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-only", action="store_true", help="Report current state without updating alerts")
    parser.add_argument("--report", action="store_true", help="Print the privacy-safe WhatsApp latency report for the last 7 days")
    args = parser.parse_args()

    if args.report:
        print(json.dumps(weekly_wa_report(time.time()), separators=(",", ":")))
        return 0

    results, raw_issues = collect()
    summary = {"event": "production_monitor", "checks": results, "issue_count": len(raw_issues)}
    print(json.dumps(summary, separators=(",", ":")), flush=True)

    if args.check_only:
        return 1 if raw_issues else 0

    previous = read_state()
    previous_failures = previous.get("failures") or {}
    failures: dict[str, dict[str, Any]] = {}
    descriptions: dict[str, str] = {}
    for key, description in raw_issues:
        prior = previous_failures.get(key) or {}
        failures[key] = {"count": int(prior.get("count") or 0) + 1, "description": description}
        descriptions[key] = description

    active = sorted(key for key, item in failures.items() if item["count"] >= FAILURES_BEFORE_ALERT)
    previously_active = set(previous.get("active") or [])
    active_set = set(active)
    became_active = sorted(active_set - previously_active)
    recovered = sorted(previously_active - active_set)
    notified_active = set(previously_active)
    if became_active:
        lines = ["⚠️ Keluarga Berkembang: monitoring menemukan kendala" ]
        lines.extend(f"• {descriptions.get(key) or (failures.get(key) or {}).get('description') or key}" for key in became_active)
        delivered = send_telegram("\n".join(lines))
        print(json.dumps({"event": "monitor_alert_delivery", "kind": "problem", "delivered": delivered}), flush=True)
        if delivered:
            notified_active.update(became_active)
    if recovered:
        lines = ["✅ Keluarga Berkembang: layanan pulih" ]
        lines.extend(f"• {key}" for key in recovered)
        delivered = send_telegram("\n".join(lines))
        print(json.dumps({"event": "monitor_alert_delivery", "kind": "recovery", "delivered": delivered}), flush=True)
        if delivered:
            notified_active.difference_update(recovered)

    # Keep alerts pending until Telegram confirms delivery so transient failures retry next cycle.
    write_state({"failures": failures, "active": sorted(notified_active), "updated_at": time.time()})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
