import importlib.util
import datetime
import pathlib
import subprocess
import unittest
from types import SimpleNamespace
spec=importlib.util.spec_from_file_location("collector",pathlib.Path(__file__).resolve().parents[1]/"public/downloads/network-collector.py")
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
CFG={"schema":"anna-network-target-v1","organization_id":"11111111-1111-4111-8111-111111111111","asset_id":"22222222-2222-4222-8222-222222222222","kind":"printer","revision":1,"target_ip":"192.168.1.20","expected_oid":"1.3.6.1.4.1.123","expires_at":(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=1)).isoformat()}
class Collector(unittest.TestCase):
 def test_fixed_commands_no_real_network(self):
  calls=[]
  def mock(args,**kwargs):
   calls.append(args);self.assertFalse(kwargs["shell"]);self.assertEqual(args[-2],"udp:192.168.1.20:161");self.assertIn(args[-1],c.OIDS.values());self.assertIn("authPriv",args);self.assertNotIn("-A",args);self.assertNotIn("-X",args)
   return SimpleNamespace(returncode=0,stdout={c.OIDS["object_id"]:".1.3.6.1.4.1.123",c.OIDS["uptime_ticks"]:"1234",c.OIDS["interfaces"]:"2"}[args[-1]])
  self.assertEqual(c.read_values(c.validated_target(CFG),"snmpget",mock),{"object_id":"1.3.6.1.4.1.123","uptime_ticks":1234,"interfaces":2});self.assertEqual(len(calls),3)
 def test_reject_invalid_targets(self):
  for target in ("8.8.8.8","192.168.1.0/24","host.local","192.168.1.20:161","127.0.0.1","192.168.1.255","192.168.1.0"):
   with self.assertRaises(ValueError):c.validated_target({**CFG,"target_ip":target})
 def test_expired_target(self):
  with self.assertRaises(ValueError):c.validated_target({**CFG,"expires_at":"2000-01-01T00:00:00Z"})
 def test_oid_mismatch_stops_after_first_get(self):
  calls=[]
  def mock(args,**kwargs):calls.append(args);return SimpleNamespace(returncode=0,stdout=".1.2.3")
  with self.assertRaises(ValueError):c.read_values(CFG,"snmpget",mock)
  self.assertEqual(len(calls),1)
 def test_optional_unsupported_is_not_zero(self):
  def mock(args,**kwargs):
   if args[-1]==c.OIDS["object_id"]:return SimpleNamespace(returncode=0,stdout=".1.3.6.1.4.1.123")
   raise subprocess.TimeoutExpired(args,8)
  self.assertEqual(c.read_values(CFG,"snmpget",mock),{"object_id":"1.3.6.1.4.1.123"})
if __name__=="__main__":unittest.main()
