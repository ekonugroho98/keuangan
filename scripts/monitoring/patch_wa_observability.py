#!/usr/bin/env python3
"""Apply safe wrappers around live WhatsApp, model, and Karaya API calls."""

from __future__ import annotations

import ast
import os
import shutil
from datetime import datetime
from pathlib import Path

ROOT = Path(os.environ.get("KB_TOKEN_GATEKEEPER_ROOT", "/opt/token-gatekeeper"))


def source_method(source: str, name: str) -> tuple[int, int]:
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node.lineno - 1, node.end_lineno
    raise RuntimeError(f"Method not found: {name}")


def wrap_method(path: Path, name: str, wrapper: str) -> None:
    source = path.read_text("utf-8")
    impl_name = f"{name}_impl"
    if f"def {impl_name}(" in source:
        return

    start, end = source_method(source, name)
    lines = source.splitlines(keepends=True)
    original = lines[start:end]
    original[0] = original[0].replace(f"def {name}(", f"def {impl_name}(", 1)
    patched = "".join(lines[:start]) + wrapper + "".join(original) + "".join(lines[end:])
    ast.parse(patched)

    path.write_text(patched, "utf-8")


def ensure_import(path: Path, import_line: str) -> None:
    source = path.read_text("utf-8")
    if import_line in source:
        return
    lines = source.splitlines(keepends=True)
    insert_at = 0
    for index, line in enumerate(lines):
        if line.startswith("from __future__ import"):
            insert_at = index + 1
        elif insert_at and (line.startswith("import ") or line.startswith("from ")):
            insert_at = index + 1
        elif insert_at and line.strip() and not line.lstrip().startswith("#"):
            break
    lines.insert(insert_at, import_line + "\n")
    path.write_text("".join(lines), "utf-8")


def main() -> None:
    wa = ROOT / "wa_controller.py"
    finance = ROOT / "kb_finance_agent.py"

    for path, method_names in (
        (wa, ("_handle_inbound_wa_event_impl", "send_bridge_message_impl")),
        (finance, ("_call_llm_impl", "karaya_req_impl")),
    ):
        source = path.read_text("utf-8")
        if not all(f"def {name}(" in source for name in method_names):
            backup = path.with_name(path.name + ".before-monitoring-" + datetime.now().strftime("%Y%m%d%H%M%S%f"))
            shutil.copy2(path, backup)

    ensure_import(wa, "from kb_observability import finish_wa_turn, record_stage, start_wa_turn")
    ensure_import(finance, "from kb_observability import record_stage")

    wa_source = wa.read_text("utf-8")
    if 'ev["_monitor_polled_at"] = time.monotonic()' not in wa_source:
        markers = (
            "            if not isinstance(ev, dict):\n                continue\n",
            "                if not isinstance(ev, dict):\n                    continue\n",
        )
        marker = next((candidate for candidate in markers if candidate in wa_source), None)
        if marker is None:
            raise RuntimeError("WhatsApp poll event loop was not found; refusing to patch")
        indentation = marker.split("if not isinstance", 1)[0]
        wa.write_text(
            wa_source.replace(marker, marker + indentation + 'ev["_monitor_polled_at"] = time.monotonic()\n', 1),
            "utf-8",
        )

    wa_wrapper = '''    def _handle_inbound_wa_event(
        self,
        household_id: str,
        binding_row: dict[str, Any],
        port: int,
        ev: dict[str, Any],
        allowed_groups: set[str],
        require_mention: bool,
    ) -> None:
        chat_id = str(ev.get("chatId") or "")
        is_group = bool(ev.get("isGroup")) or chat_id.endswith("@g.us")
        body = str(ev.get("body") or "").strip()
        has_media = bool(ev.get("hasMedia"))
        track = is_group and chat_id in allowed_groups
        if body.startswith(ZERO_WIDTH_BOT_MARK) or body.startswith("☤ *Hermes"):
            track = False
        if track and require_mention and not has_media:
            mentioned = ev.get("mentionedIds") or []
            bot_ids = ev.get("botIds") or []
            track = any(m in bot_ids for m in mentioned) or ("@asisten" in body.lower()) or body.startswith("/")

        if not track:
            return self._handle_inbound_wa_event_impl(
                household_id, binding_row, port, ev, allowed_groups, require_mention,
            )

        media_type = str(ev.get("mediaType") or "")
        kind = "receipt" if has_media and media_type == "image" else "voice" if has_media and media_type in ("ptt", "audio") else "text" if not has_media else "media"
        context = start_wa_turn(kind)
        polled_at = ev.get("_monitor_polled_at")
        if isinstance(polled_at, (int, float)):
            record_stage("wa_poll_wait", (time.monotonic() - polled_at) * 1000)
        try:
            self._handle_inbound_wa_event_impl(
                household_id, binding_row, port, ev, allowed_groups, require_mention,
            )
        except Exception:
            finish_wa_turn("error")
            raise
        else:
            finish_wa_turn("sent" if context["send_count"] else "no_reply")

'''

    send_wrapper = '''    def send_bridge_message(
        self,
        bridge_port: int,
        chat_id: str,
        message: str,
        reply_to: str | None = None,
    ) -> bool:
        if not message or not chat_id:
            return False
        started = time.monotonic()
        try:
            result = self._send_bridge_message_impl(bridge_port, chat_id, message, reply_to)
            record_stage("whatsapp_send", (time.monotonic() - started) * 1000, result)
            return result
        except Exception:
            record_stage("whatsapp_send", (time.monotonic() - started) * 1000, False)
            raise

'''

    llm_wrapper = '''    def _call_llm(
        self,
        ai_api_key: str,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        max_tokens: int = 1000,
    ) -> tuple[int, dict[str, Any]]:
        started = time.monotonic()
        result = self._call_llm_impl(ai_api_key, model, messages, tools, max_tokens)
        record_stage("llm", (time.monotonic() - started) * 1000, result[0] < 400)
        return result

'''

    api_wrapper = '''    def karaya_req(
        self,
        karaya_api_key: str,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        _retried_feature: bool = False,
        *,
        timeout: float = 45.0,
    ) -> tuple[int, dict[str, Any]]:
        started = time.monotonic()
        result = self.karaya_req_impl(
            karaya_api_key, method, path, body,
            _retried_feature=_retried_feature, timeout=timeout,
        )
        record_stage("karaya_api", (time.monotonic() - started) * 1000, result[0] < 400)
        return result

'''

    # Wrappers are inserted independently; AST validation happens before each source file is written.
    wrap_method(wa, "_handle_inbound_wa_event", wa_wrapper)
    wrap_method(wa, "send_bridge_message", send_wrapper)
    wrap_method(finance, "_call_llm", llm_wrapper)
    wrap_method(finance, "karaya_req", api_wrapper)

    print("WhatsApp timing wrappers installed; backups retained beside source files.")


if __name__ == "__main__":
    main()
