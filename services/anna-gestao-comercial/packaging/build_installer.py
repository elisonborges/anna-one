"""Generate an offline NSIS installer from the verified portable payload.
Per-user, versioned folder; uninstall removes only known program files.
No service, firewall rule, database, browser launch or external download at runtime.
"""
import argparse,hashlib,pathlib,re,subprocess
from build_windows import VERSION

def safe_path(path):
    text=str(path)
    if any(ch in text for ch in ('\n','\r','"','$')):raise ValueError('Unsupported installer path')
    return text

def script(payload,out,arch):
    payload=pathlib.Path(payload).resolve();out=pathlib.Path(out).resolve()
    assert arch in ('x86','x64') and payload.is_dir()
    files=sorted(x.relative_to(payload) for x in payload.rglob('*') if x.is_file())
    assert files and not any(x.is_symlink() for x in payload.rglob('*'))
    assert pathlib.Path('runtime/python.exe') in files and pathlib.Path('app/core.py') in files
    assert pathlib.Path('INICIAR-PDV.cmd') in files
    assert all(x.suffix.lower() not in ('.sqlite','.db','.annabackup') for x in files)
    for f in files:safe_path(f)
    title=f'AnnA Commerce PDV {VERSION} ({arch})';shortcut=title+'.lnk';config_shortcut=f'Configurar {title}.lnk';reg=f'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AnnACommerce-{VERSION}-{arch}'
    sections=['Unicode true','!include "MUI2.nsh"','!include "x64.nsh"','!include "LogicLib.nsh"',f'Name "{title}"',f'OutFile "{safe_path(out)}"',f'InstallDir "$LOCALAPPDATA\\AnnA One\\Commerce PDV\\{VERSION}-{arch}"','RequestExecutionLevel user','SetCompressor /SOLID lzma','!insertmacro MUI_PAGE_WELCOME','!insertmacro MUI_PAGE_INSTFILES','!insertmacro MUI_UNPAGE_CONFIRM','!insertmacro MUI_UNPAGE_INSTFILES','!insertmacro MUI_LANGUAGE "PortugueseBR"','Function .onInit','SetShellVarContext current']
    if arch=='x64':sections+=['${IfNot} ${RunningX64}','MessageBox MB_ICONSTOP "Use o instalador x86 em Windows de 32 bits." /SD IDOK','SetErrorLevel 1','Abort','${EndIf}']
    sections+=['IfFileExists "$INSTDIR\\runtime\\python.exe" 0 +4','MessageBox MB_ICONSTOP "Esta versão já está instalada. Nenhum arquivo foi substituído." /SD IDOK','SetErrorLevel 1','Abort','FunctionEnd','Section "Instalar"','SetShellVarContext current']
    for f in files:
        parent=str(f.parent).replace('/','\\');dest='$INSTDIR'+('\\'+parent if parent!='.' else '')
        sections += [f'SetOutPath "{dest}"',f'File "{safe_path(payload/f)}"']
    sections+=['SetOutPath "$INSTDIR"','WriteUninstaller "$INSTDIR\\uninstall.exe"','CreateDirectory "$SMPROGRAMS\\AnnA One"',f'CreateShortCut "$DESKTOP\\{shortcut}" "$INSTDIR\\INICIAR-PDV.cmd"',f'CreateShortCut "$SMPROGRAMS\\AnnA One\\{shortcut}" "$INSTDIR\\INICIAR-PDV.cmd"',f'WriteRegStr HKCU "{reg}" "DisplayName" "{title}"',f'WriteRegStr HKCU "{reg}" "DisplayVersion" "{VERSION}"',f'WriteRegStr HKCU "{reg}" "UninstallString" \'"$INSTDIR\\uninstall.exe"\'', 'SectionEnd','Section "Uninstall"','SetShellVarContext current',f'Delete "$DESKTOP\\{shortcut}"',f'Delete "$SMPROGRAMS\\AnnA One\\{shortcut}"','RMDir "$SMPROGRAMS\\AnnA One"']
    if pathlib.Path('CONFIGURAR-PDV.cmd') in files:
        i=sections.index('SectionEnd');sections.insert(i,f'CreateShortCut "$SMPROGRAMS\\AnnA One\\{config_shortcut}" "$INSTDIR\\CONFIGURAR-PDV.cmd"')
        i=sections.index('RMDir "$SMPROGRAMS\\AnnA One"');sections.insert(i,f'Delete "$SMPROGRAMS\\AnnA One\\{config_shortcut}"')
    for f in reversed(files):sections.append('Delete "$INSTDIR\\'+str(f).replace('/','\\')+'"')
    for d in sorted({parent for f in files for parent in f.parents if parent!=pathlib.Path('.')},key=lambda p:(len(p.parts),str(p)),reverse=True):sections.append('RMDir "$INSTDIR\\'+str(d).replace('/','\\')+'"')
    sections+=['Delete "$INSTDIR\\uninstall.exe"',f'DeleteRegKey HKCU "{reg}"','RMDir "$INSTDIR"','SectionEnd']
    return '\n'.join(sections)+'\n'

def main():
    p=argparse.ArgumentParser();p.add_argument('--arch',choices=['x86','x64'],required=True);p.add_argument('--payload',type=pathlib.Path,required=True);p.add_argument('--output',type=pathlib.Path,required=True);p.add_argument('--compiler',required=True);a=p.parse_args()
    a.output.mkdir(parents=True,exist_ok=True)
    out=a.output/f'AnnA_Commerce_PDV_v{VERSION}_Setup_{a.arch}.exe';src=a.output/f'installer-{a.arch}.nsi'
    src.write_text(script(a.payload,out,a.arch),encoding='utf-8-sig')
    subprocess.run([a.compiler,'/V3',str(src.resolve())],check=True)
    assert out.is_file() and out.read_bytes()[:2]==b'MZ'
    digest=hashlib.sha256(out.read_bytes()).hexdigest();out.with_suffix('.exe.sha256').write_text(digest+'  '+out.name+'\n',encoding='ascii');print(out.name,digest)
if __name__=='__main__':main()
