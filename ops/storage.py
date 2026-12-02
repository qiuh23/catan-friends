#!/usr/bin/python3
"""Measure free space and growth on the host and in Catan directories."""
import json
import os
import subprocess
import time
from pathlib import Path

STATE = Path('/var/lib/catan-friends-deploy-state/storage.json')
GIB = 1024**3
DAY = 86400


def size(root):
    return sum(p.stat().st_size for p in Path(root).rglob('*') if p.is_file() and not p.is_symlink()) if Path(root).exists() else 0


def growth_per_day(used, baseline, elapsed):
    return max(0, used - baseline) * DAY / elapsed if elapsed >= DAY else None


def inspect():
    v = os.statvfs('/')
    total = v.f_blocks * v.f_frsize
    free = v.f_bavail * v.f_frsize
    host_used = total - free
    now = time.time()
    used = sum(size(p) for p in [
        '/opt/catan-friends/releases', '/var/lib/catan-friends',
        '/var/log/catan-friends', '/var/backups/catan-friends',
    ])
    try:
        old = json.loads(STATE.read_text())
    except (OSError, ValueError):
        old = {}

    baseline_at = old.get('baselineAt', now)
    baseline = old.get('baselineBytes', used)
    host_baseline_at = old.get('hostBaselineAt', now)
    host_baseline = old.get('hostBaselineBytes', host_used)
    daily = growth_per_day(used, baseline, now - baseline_at)
    host_daily = growth_per_day(host_used, host_baseline, now - host_baseline_at)
    forecast_daily = max(daily or 0, host_daily or 0)
    days = (free - 5 * GIB) / forecast_daily if forecast_daily else None

    level = 'ok'
    if free < 5 * GIB or free / total < .10:
        level = 'critical'
    elif free / total < .20 or (days is not None and days < 14):
        level = 'warning'
    report = {
        'at': now, 'freeBytes': free, 'totalBytes': total, 'catanBytes': used,
        'growthBytesPerDay': daily, 'daysUntil5GiB': days, 'level': level,
        'baselineAt': baseline_at, 'baselineBytes': baseline,
        'hostUsedBytes': host_used, 'hostBaselineAt': host_baseline_at,
        'hostBaselineBytes': host_baseline, 'hostGrowthBytesPerDay': host_daily,
    }
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(json.dumps(report) + '\n')
    os.replace(temporary, STATE)
    if level != 'ok':
        subprocess.run([
            'logger', '-p', 'daemon.err' if level == 'critical' else 'daemon.warning',
            '-t', 'catan-friends',
            f'Storage {level}; freeMiB={free//1024**2}; check {STATE}; no data automatically deleted.',
        ], check=True)
    print(json.dumps({k: report[k] for k in [
        'freeBytes', 'catanBytes', 'growthBytesPerDay', 'daysUntil5GiB', 'level',
        'hostUsedBytes', 'hostGrowthBytesPerDay',
    ]}))


if __name__ == '__main__':
    inspect()
