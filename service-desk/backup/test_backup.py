import unittest, tempfile, os, secrets
from pathlib import Path
from backup import pack,unpack,connection,write_new
class TestBackup(unittest.TestCase):
 def test_independent_keys_and_integrity(self):
  m,a=secrets.token_bytes(32),secrets.token_bytes(32);data=b'PGDMP synthetic archive'
  source={'host':'localhost','port':5432,'database':'source'}
  blob=pack(data,[m,a],source)
  self.assertNotIn(data,blob);self.assertEqual(unpack(blob,m)[1],data);self.assertEqual(unpack(blob,a)[1],data)
  for bad in [secrets.token_bytes(32),b'0'*32]:
   with self.assertRaises(Exception):unpack(blob,bad)
  damaged=blob[:-1]+bytes([blob[-1]^1])
  with self.assertRaises(Exception):unpack(damaged,m)
  with self.assertRaises(ValueError):pack(data,[m,m],source)
 def test_dsn_and_exclusive_file(self):
  source,e=connection('postgresql://u:p%40ss@host.example/db?sslmode=require')
  self.assertEqual(source,{'host':'host.example','port':5432,'database':'db'});self.assertEqual(e['PGPASSWORD'],'p@ss')
  for d in ['postgresql://u:p@host.example/db?sslmode=disable','postgresql://u:p@host-pooler.example/db']:
   with self.assertRaises(ValueError):connection(d)
  with tempfile.TemporaryDirectory() as tmp:
   f=Path(tmp)/'key';write_new(f,b'new')
   with self.assertRaises(FileExistsError):write_new(f,b'overwrite')
   self.assertEqual(f.read_bytes(),b'new')
if __name__=='__main__':unittest.main()
