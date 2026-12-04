import importlib.util, unittest
from unittest.mock import patch
from types import SimpleNamespace
from pathlib import Path
spec=importlib.util.spec_from_file_location('collector',Path(__file__).parents[1]/'scripts/usage-feed/push_usage.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Costs(unittest.TestCase):
 def test_sanitizes_cost_data(self):
  import json
  row={'provider':'codex','updatedAt':'2026-11-06T16:00:00Z','projects':[{'path':'secret'}], 'accountEmail':'private','sessionCostUSD':0,'daily':[{'date':'2026-11-06','totalCost':0,'totalTokens':0,'modelBreakdowns':['private']}]}
  with patch.object(m.subprocess,'run',return_value=SimpleNamespace(stdout=json.dumps([row]))):
   out=m.fetch_costs();self.assertEqual(out['codex']['todayCostUSD'],0);self.assertEqual(out['codex']['daily'][0],{'date':'2026-11-06','costUSD':0,'tokens':0});self.assertNotIn('secret',json.dumps(out));self.assertNotIn('private',json.dumps(out))
 def test_failed_scan_does_not_publish_zero(self):
  with patch.object(m.subprocess,'run',return_value=SimpleNamespace(stdout='[{"provider":"claude","error":"failed"}]')):self.assertEqual(m.fetch_costs(),{})
class Antigravity(unittest.TestCase):
 def test_exact_group_and_public_fields_only(self):
  row={'name':'Weekly Limit Remaining','remaining_fraction':.9977,'reset_time':'2026-12-11T00:00:00Z','account_id':'private'}
  short={'name':'Five Hour Limit Remaining','remaining_fraction':0,'reset_time':'1970-01-01T00:00:00Z'}
  groups=[{'name':'Claude and GPT models','buckets':[dict(row,remaining_fraction=1)]},{'name':'Gemini Models','buckets':[row,short]}]
  raw={'response':'private','command':{'name':'usage','data':{'groups':groups}}}
  self.assertEqual(m.antigravity_windows(raw),{'weekly':{'remainingPercent':99.77,'resetsAt':'2026-12-11T00:00:00Z'},'fiveHour':{'remainingPercent':0,'resetsAt':None}})
  row['remaining_fraction']=True
  self.assertNotIn('weekly',m.antigravity_windows(raw))
  self.assertEqual(m.antigravity_windows({}),{})
 def test_cli_failure_has_no_error_details_or_numbers(self):
  with patch.object(m.subprocess,'run',side_effect=m.subprocess.TimeoutExpired('agy',30)):
   self.assertEqual(m.fetch_antigravity(),{'windows':{}})
if __name__=='__main__':unittest.main()
