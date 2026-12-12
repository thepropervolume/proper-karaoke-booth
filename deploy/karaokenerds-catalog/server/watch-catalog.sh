#!/bin/bash
set -euo pipefail

catalog=tpv-karaoke-catalog.service
state=/run/tpv-karaoke-catalog-watchdog

healthy() {
    curl --fail --silent --noproxy '*' --max-time 4 --max-filesize 16384 \
        'http://127.0.0.1:8765/v1/catalog/public/status' |
        python3 -c 'import json, sys; data = json.load(sys.stdin); count = data["searchableCount"]; sys.exit(not (type(count) is int and count >= 0))' 2>/dev/null
}

if healthy; then exit 0; fi
# Leave deliberately disabled services and database outages to their owners.
systemctl is-enabled --quiet "$catalog" || exit 0
systemctl is-active --quiet mysql.service || exit 0
sleep 5
if healthy; then exit 0; fi
systemctl is-active --quiet mysql.service || exit 0
[[ ! -e /run/tpv-karaoke-catalog-maintenance ]] || exit 0
case "$(systemctl show "$catalog" --property=ActiveState --value)" in
    active|inactive|failed) ;;
    *) exit 0 ;;
esac

# Use monotonic seconds so a wall-clock adjustment cannot bypass the cooldown.
read -r uptime _ </proc/uptime
now=${uptime%%.*}
last=
if [[ -f "$state/last-recovery" ]]; then
    read -r last <"$state/last-recovery" || true
fi
if [[ "$last" =~ ^[0-9]{1,12}$ ]] && (( now >= 10#$last && now - 10#$last < 600 )); then
    exit 0
fi
# Record the attempt even if restarting fails. This avoids repeated disruption
# when the backend is active but its database or credentials need attention.
printf '%s\n' "$now" >"$state/last-recovery"
echo "Catalog health check failed twice. Restarting the catalog service only."
systemctl restart "$catalog"
for attempt in 1 2 3; do
    if healthy; then
        echo 'Catalog health restored.'
        exit 0
    fi
    sleep 3
done
echo 'Catalog is still unhealthy after restart. Check the catalog service journal.' >&2
exit 1
