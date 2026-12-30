"""Create a portable, hash-pinned Windows pilot package; no pip or OS installation."""
import argparse, hashlib, io, json, pathlib, struct, urllib.request, zipfile, shutil
ROOT=pathlib.Path(__file__).resolve().parents[1]
VERSION='0.2.10'
RUNTIME='3.14.11'
PROFILES={
 'x64':('amd64','52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964',0x8664),
 'x86':('win32','f1543601436a99754e06c366269424551fe78fd204a17d08b159ff6e64ac0128',0x14c)
}
LAUNCHER=r"""@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0runtime\python.exe" (
  echo Pacote incompleto. Extraia todo o ZIP antes de iniciar.
  pause
  exit /b 1
)
"%~dp0runtime\python.exe" -X utf8 -B "%~dp0app\server.py" %*
if errorlevel 1 (
  echo O PDV nao iniciou ou foi encerrado com erro.
  pause
  exit /b 1
)
"""
README="""AnnA Commerce PDV - piloto portátil Windows (v0.2.10, frente de caixa otimizada)
================================================================
1. Extraia o ZIP COMPLETO em uma pasta local (não abra diretamente no ZIP).
2. Dê dois cliques em INICIAR-PDV.cmd.
3. Aguarde abrir a tela no navegador. Mantenha a janela do terminal aberta.
4. Para encerrar, pressione Ctrl+C na janela do terminal. Para retomar, abra novamente.

Não é necessário instalar Python, Node, SQLite, servidor remoto ou usar internet.
Windows 10/11 compatível com a arquitetura do pacote; sistemas antigos sem suporte
não foram homologados. Use x64 para Windows 64 bits e x86 para Windows 32 bits.
O interpretador Python oficial é incluído na pasta runtime, com sua licença.
O arquivo piloto padrão permanece em %USERPROFILE%\\.anna-gc-piloto\\pilot.sqlite.
Encerre totalmente o piloto anterior antes de abrir este. O mesmo banco é mantido;
a primeira abertura gera uma cópia consistente anterior à migração, sem sobrescrever
cópias antigas. O piloto antigo não deve ser reaberto sobre o banco atualizado. Nenhuma base é fornecida
no pacote e nenhuma venda ou configuração real é habilitada.

Somente dados fictícios; pagamentos e impressão são simulados/gerenciais.
O link privado do terminal é válido apenas para o processo local; não compartilhe.
Caso a porta 8787 esteja em uso, encerre a instância anterior normalmente.
A aplicação não deve ser exposta na rede. Instalador definitivo, assinatura de
pacotes e homologação de hardware físico são etapas futuras.

Origem Python: https://www.python.org/downloads/release/python-31411/
Código da aplicação: AnnA One, AnnA Commerce v0.2.10.
"""
def machine(binary):
    assert binary[:2]==b'MZ'
    pe=struct.unpack_from('<I',binary,0x3c)[0]
    assert binary[pe:pe+4]==b'PE\0\0'
    return struct.unpack_from('<H',binary,pe+4)[0]
def verify_runtime(raw,arch):
    suffix,expected,pe=PROFILES[arch]
    assert hashlib.sha256(raw).hexdigest()==expected, 'SHA-256 diferente do publicado pela Python Software Foundation'
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert z.testzip() is None
        names=set(z.namelist());required={'python.exe','python314.dll','python314.zip','python314._pth','_sqlite3.pyd','sqlite3.dll','LICENSE.txt'}
        assert required<=names
        assert machine(z.read('python.exe'))==pe and machine(z.read('_sqlite3.pyd'))==pe
        assert all(pathlib.PurePosixPath(n).name==n for n in names),'Unexpected runtime paths'
    return expected
def build(arch,output,local_dir=None):
    suffix,_,_=PROFILES[arch]
    url=f'https://www.python.org/ftp/python/{RUNTIME}/python-{RUNTIME}-embed-{suffix}.zip'
    if local_dir is not None:raw=(local_dir/f'{arch}.zip').read_bytes()
    else:
        with urllib.request.urlopen(url,timeout=90) as r:raw=r.read(32*1024*1024)
    digest=verify_runtime(raw,arch)
    output.mkdir(parents=True,exist_ok=True)
    path=output/f'AnnA_PDV_Lite_v{VERSION}_Portatil_Windows_{arch}.zip'
    prefix=f'AnnA_PDV_Lite_{arch}/'
    with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as out:
        with zipfile.ZipFile(io.BytesIO(raw)) as src:
            for name in src.namelist():
                content=src.read(name)
                if name=='python314._pth':
                    # Keep isolated runtime and explicitly include private application directory.
                    content=b'python314.zip\r\n.\r\n..\\app\r\n#import site\r\n'
                out.writestr(prefix+'runtime/'+name,content)
        for n in ('core.py','server.py','README.md'):
            out.write(ROOT/n,prefix+'app/'+n)
        for n in sorted((ROOT/'web').glob('*')):
            if n.is_file():out.write(n,prefix+'app/web/'+n.name)
        for n in ('test_core.py','test_http.py','test_management.py','benchmark.py'):
            out.write(ROOT/'tests'/n,prefix+'app/tests/'+n)
        out.writestr(prefix+'INICIAR-PDV.cmd',LAUNCHER.replace('\n','\r\n').encode('ascii'))
        out.writestr(prefix+'LEIA-ME.txt',README.replace('\n','\r\n').encode('utf-8-sig'))
        out.writestr(prefix+'runtime/ORIGEM.json',json.dumps({'version':RUNTIME,'architecture':arch,'url':url,'sha256_upstream':digest,'note':'Somente python314._pth adaptado para app privada; restantes bytes preservados.'},ensure_ascii=False,indent=2))
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        assert not any(n.endswith(('.sqlite','.db','.wal')) for n in z.namelist())
        assert machine(z.read(prefix+'runtime/python.exe'))==PROFILES[arch][2]
        assert z.read(prefix+'app/core.py')==(ROOT/'core.py').read_bytes()
        with zipfile.ZipFile(io.BytesIO(raw)) as src:
            for n in src.namelist():
                if n!='python314._pth':assert z.read(prefix+'runtime/'+n)==src.read(n)
    print(f'{path}: {path.stat().st_size:,} bytes, SHA256 {hashlib.sha256(path.read_bytes()).hexdigest()}')
    return path
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--arch',choices=PROFILES,required=True);p.add_argument('--output',type=pathlib.Path,required=True);p.add_argument('--runtime-cache',type=pathlib.Path);p.add_argument('--extract',type=pathlib.Path);args=p.parse_args()
    path=build(args.arch,args.output,args.runtime_cache)
    if args.extract:
        with zipfile.ZipFile(path) as z:z.extractall(args.extract)
