from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import runway_local as m


class RunwayLocal(unittest.TestCase):
    def test_quota_allowlist_units_and_epochs(self):
        now = datetime.now(timezone.utc)
        raw = {'conversation_id': 'PRIVATE', 'command': {'name': 'usage', 'data': {'groups': [
            {'name': 'Claude and GPT models', 'buckets': []}, {'name': 'Gemini Models', 'buckets': [
            {'name': 'Weekly Limit Remaining', 'remaining_fraction': 0, 'reset_time': '1970-01-01T00:00:00Z'},
            {'name': 'Five Hour Limit Remaining', 'remaining_fraction': .75, 'reset_time': '2099-12-03T12:30:00Z', 'account_id': 'PRIVATE'}]}]}}}
        out = m.quota(raw, now)
        self.assertEqual(out['windows']['weekly'], {'remainingPercent': 0, 'resetsAt': None})
        self.assertEqual(out['windows']['fiveHour'], {'remainingPercent': 75, 'resetsAt': '2099-12-03T12:30:00Z'})
        self.assertNotIn('PRIVATE', json.dumps(out))
        raw['command']['data']['groups'][1]['buckets'][1]['remaining_fraction'] = True
        self.assertIsNone(m.quota(raw, now)['windows']['fiveHour']['remainingPercent'])
        self.assertEqual(m.quota({}, now)['windows'], {})

    def test_collection_failure_invalidates_prior_snapshot_but_keeps_other_source(self):
        feed = {'providers': []}
        with tempfile.TemporaryDirectory() as path, mock.patch.object(m, 'DEST', Path(path)), \
                mock.patch.object(m.subprocess, 'run', side_effect=OSError), \
                mock.patch.object(m, 'read_public_feed', return_value=feed), mock.patch('builtins.print'):
            snapshot = Path(path) / 'Current Runway.json'
            snapshot.write_text('{"old":true}')
            m.refresh()
            self.assertEqual(json.loads(snapshot.read_text()), {'v': 1, 'antigravity': None, 'feed': feed})
            self.assertEqual(snapshot.stat().st_mode & 0o777, 0o600)

    def test_refuses_shared_directory(self):
        with tempfile.TemporaryDirectory() as path, mock.patch.object(m, 'DEST', Path(path)):
            Path(path).chmod(0o755)
            with self.assertRaises(PermissionError):
                m.refresh()


if __name__ == '__main__':
    unittest.main()
