import pathlib,sys,tempfile,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'packaging'))
from build_installer import script
class InstallerTests(unittest.TestCase):
    def test_script_is_per_user_and_never_recursively_removes_data(self):
        with tempfile.TemporaryDirectory() as folder:
            root=pathlib.Path(folder)/'payload';(root/'runtime').mkdir(parents=True);(root/'app').mkdir()
            for x in ('runtime/python.exe','app/core.py','INICIAR-PDV.cmd','CONFIGURAR-PDV.cmd'): (root/x).write_text('fixture')
            s=script(root,pathlib.Path(folder)/'setup.exe','x64')
            self.assertIn('RequestExecutionLevel user',s);self.assertIn('InstallDir "$LOCALAPPDATA',s);self.assertIn('RunningX64',s)
            self.assertIn('CreateShortCut "$DESKTOP',s);self.assertIn('WriteUninstaller',s);self.assertIn('CONFIGURAR-PDV.cmd',s);self.assertIn('Configurar AnnA Commerce PDV',s)
            self.assertIn('Delete "$INSTDIR\\runtime\\python.exe"',s);self.assertNotIn('RMDir /r',s);self.assertNotIn('.anna-gc-piloto',s)
            self.assertNotIn('RunningX64',script(root,pathlib.Path(folder)/'setup.exe','x86').split('Function .onInit')[1].split('FunctionEnd')[0])
            (root/'database.sqlite').write_text('fixture')
            with self.assertRaises(AssertionError):script(root,pathlib.Path(folder)/'setup.exe','x86')
if __name__=='__main__':unittest.main()
