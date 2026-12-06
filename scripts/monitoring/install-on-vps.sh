#!/usr/bin/env bash
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run this installer with sudo on the production VPS."
  exit 1
fi

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
install -o root -g root -m 0644 "$repo_root/scripts/monitoring/kb_observability.py" /opt/token-gatekeeper/kb_observability.py
install -o root -g root -m 0644 "$repo_root/scripts/monitoring/patch_wa_observability.py" /opt/token-gatekeeper/patch_wa_observability.py
install -o root -g root -m 0755 "$repo_root/scripts/monitoring/kb_monitor.py" /opt/token-gatekeeper/kb_monitor.py
install -o root -g root -m 0644 "$repo_root/scripts/monitoring/systemd/kb-monitor.service" /etc/systemd/system/kb-monitor.service
install -o root -g root -m 0644 "$repo_root/scripts/monitoring/systemd/kb-monitor.timer" /etc/systemd/system/kb-monitor.timer

/usr/bin/python3 /opt/token-gatekeeper/patch_wa_observability.py
/usr/bin/python3 -m py_compile /opt/token-gatekeeper/kb_observability.py /opt/token-gatekeeper/kb_monitor.py /opt/token-gatekeeper/wa_controller.py /opt/token-gatekeeper/kb_finance_agent.py
install -d -o root -g root -m 0750 /var/lib/token-gatekeeper/monitoring

if ! grep -Eq '^KB_MONITOR_TELEGRAM_CHAT_ID=.' /etc/token-gatekeeper.env; then
  echo 'Set KB_MONITOR_TELEGRAM_CHAT_ID in /etc/token-gatekeeper.env before installing monitoring.' >&2
  exit 1
fi
chmod 0600 /etc/token-gatekeeper.env

systemctl daemon-reload
systemctl restart token-gatekeeper-backend.service
systemctl enable --now kb-monitor.timer
systemctl start kb-monitor.service

systemctl is-active --quiet token-gatekeeper-backend.service
systemctl is-active --quiet kb-monitor.timer
echo "Keluarga Berkembang monitoring installed."
