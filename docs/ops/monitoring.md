# Production Monitoring

The monitoring baseline is designed to use the existing Vercel and VPS setup without adding a paid service.

## Signals

- `GET /v1/health` is a liveness check: it confirms that the API function responds.
- `GET /v1/ready` is the readiness check: it returns HTTP 503 unless the API can reach Postgres. It also reports database-check latency.
- API requests emit one structured JSON log with request ID, normalized route, status, and duration. Request and response bodies, auth headers, query strings, and household identifiers are excluded.
- The web app reports React render errors, browser errors, and unhandled promise rejections to `POST /v1/telemetry/client-errors`. The payload is bounded, rate-limited, and excludes stack traces, query strings, and user or transaction data.
- The WhatsApp control plane records per-reply processing, Karaya API, model, and WhatsApp send durations. Events contain a random trace ID and message type only; no message, group, phone, or household ID is recorded.
- WhatsApp timing samples are retained locally for 7 days and capped per day; print p50/p95 by message type and processing stage with `sudo python3 /opt/token-gatekeeper/kb_monitor.py --report`.
- The VPS monitor checks the public web app, API readiness, Gatekeeper services, WhatsApp bridge connectivity, and recent WhatsApp response latency. Alerts go to the configured Telegram operations chat on state changes and recovery.

## First-response workflow

1. Check the Vercel project `karaya-api-v1` Observability logs and filter `event=http_request` or `event=browser_error`.
2. Match API failures using `request_id` from the client response or the structured log.
3. On the production VPS, inspect `sudo journalctl -u kb-monitor.service -n 100 --no-pager` for check results and `sudo journalctl -u token-gatekeeper-backend.service --since '30 minutes ago' --no-pager | grep 'wa_reply_timing'` for WhatsApp stages.
4. Use the Vercel `GET /v1/ready` check to distinguish an API deployment issue from a database issue.
5. Use Beszel for host CPU, memory, disk, and network pressure.

## Alert thresholds

- Web/API/Gatekeeper check failure: 3 consecutive two-minute checks (about 6 minutes).
- WhatsApp bridge disconnected: 3 consecutive two-minute checks for a paired session (about 6 minutes).
- WhatsApp inbound delivery or send duration: over 10 seconds.
- WhatsApp reply p95 over the rolling 15-minute window: 30 seconds for text, 60 seconds for voice, or 90 seconds for receipts; at least 5 messages are required before a percentile alert is emitted.
- Recovery notifications are sent after a previously active alert clears.
- Telegram delivery is logged; failed notifications remain pending and retry on the next check.

Thresholds are starting points. Review real p50/p95 values after the first week and adjust them to observed traffic.

## Privacy and retention

Monitoring events contain only operational metadata. Never add chat text, receipt contents, financial amounts, phone numbers, group identifiers, household IDs, API keys, or authorization headers. Vercel's base Observability retention is short, so export logs before relying on longer-term trend analysis.
