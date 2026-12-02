"""Exercise storage reporting with an isolated state file and disk samples."""
import io
import json
import tempfile
import unittest
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from ops import storage


class StorageForecast(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        temp = stack.enter_context(tempfile.TemporaryDirectory())
        self.state = Path(temp) / 'storage.json'
        stack.enter_context(patch.object(storage, 'STATE', self.state))
        self.logger = stack.enter_context(patch.object(storage.subprocess, 'run'))

    def sample(self, at, free_gib, catan_gib):
        disk = SimpleNamespace(f_frsize=4096, f_blocks=40 * storage.GIB // 4096,
                               f_bavail=free_gib * storage.GIB // 4096, f_bfree=0)
        with ExitStack() as stack:
            statvfs = stack.enter_context(patch.object(storage.os, 'statvfs', return_value=disk))
            stack.enter_context(patch.object(storage.time, 'time', return_value=at))
            stack.enter_context(patch.object(storage, 'size', side_effect=[catan_gib * storage.GIB, 0, 0, 0]))
            stdout = stack.enter_context(redirect_stdout(io.StringIO()))
            storage.inspect()
        statvfs.assert_called_once_with('/')
        report = json.loads(self.state.read_text())
        for key, value in json.loads(stdout.getvalue()).items():
            self.assertEqual(report[key], value)
        return report

    def test_legacy_state_retains_catan_baseline_and_starts_host_baseline(self):
        self.state.write_text(json.dumps({'baselineAt': 100, 'baselineBytes': storage.GIB}))
        at = 100 + storage.DAY
        report = self.sample(at, free_gib=23, catan_gib=2)
        self.assertEqual(report, {
            'at': at, 'freeBytes': 23 * storage.GIB, 'totalBytes': 40 * storage.GIB,
            'catanBytes': 2 * storage.GIB, 'growthBytesPerDay': storage.GIB,
            'daysUntil5GiB': 18, 'level': 'ok', 'baselineAt': 100,
            'baselineBytes': storage.GIB, 'hostUsedBytes': 17 * storage.GIB,
            'hostBaselineAt': at, 'hostBaselineBytes': 17 * storage.GIB,
            'hostGrowthBytesPerDay': None,
        })

    def test_other_releases_trigger_warning_after_a_day(self):
        first = self.sample(100, free_gib=30, catan_gib=2)
        self.assertIsNone(first['hostGrowthBytesPerDay'])
        before_day = self.sample(100 + storage.DAY - 1, free_gib=25, catan_gib=2)
        self.assertIsNone(before_day['hostGrowthBytesPerDay'])
        self.assertIsNone(before_day['daysUntil5GiB'])
        report = self.sample(100 + storage.DAY, free_gib=20, catan_gib=2)
        self.assertEqual(report['growthBytesPerDay'], 0)
        self.assertEqual(report['hostBaselineAt'], first['at'])
        self.assertEqual(report['hostBaselineBytes'], first['hostUsedBytes'])
        self.assertEqual(report['hostGrowthBytesPerDay'], 10 * storage.GIB)
        self.assertEqual(report['daysUntil5GiB'], 1.5)
        self.assertEqual(report['level'], 'warning')
        self.logger.assert_called_once()
        self.assertEqual(self.logger.call_args.args[0][2], 'daemon.warning')

    def test_catan_growth_can_be_faster_than_host_growth(self):
        self.sample(100, free_gib=30, catan_gib=1)
        report = self.sample(100 + 2 * storage.DAY, free_gib=28, catan_gib=5)
        self.assertEqual(report['hostGrowthBytesPerDay'], storage.GIB)
        self.assertEqual(report['growthBytesPerDay'], 2 * storage.GIB)
        self.assertEqual(report['daysUntil5GiB'], 11.5)


if __name__ == '__main__':
    unittest.main()
