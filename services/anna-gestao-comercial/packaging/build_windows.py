"""Create a portable, hash-pinned Windows pilot package; no pip or OS installation."""
import argparse, hashlib, io, json, pathlib, struct, urllib.request, zipfile, shutil
ROOT=pathlib.Path(__file__).resolve().parents[1]
VERSION='0.2.54'
RUNTIME='3.14.11'
PROFILES={
 'x64':('amd64','52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964',0x8664),
 'x86':('win32','f1543601436a99754e06c366269424551fe78fd204a17d08b159ff6e64ac0128',0x14c)
}
CRYPTO_VERSION='3.24.1'
CRYPTO_WHEELS={
 'x86':('https://files.pythonhosted.org/packages/3a/c0/d017e1b031af3bfabe8a61a522471a7c09d754db65650469ef9210a291c9/pycryptodome-3.24.1-cp37-abi3-win32.whl','91c0a79c97bf0c24a608d29423c44c5463e26214b60a685d53fb4de3b69b7fc8'),
 'x64':('https://files.pythonhosted.org/packages/8c/b1/f4b32febb3a88f73744deb4b5c8187e5e5ed5a24fd4ee54d965ccbc569cf/pycryptodome-3.24.1-cp37-abi3-win_amd64.whl','c00aa444033bac0379413728e92223c7e2f2b5b85fb3e9284fee19239b6ad8a4')
}
LAUNCHER=r"""@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0runtime\python.exe" (
  echo Pacote incompleto. Extraia todo o ZIP antes de iniciar.
  pause
  exit /b 1
)
"%~dp0runtime\python.exe" -X utf8 -B "%~dp0app\launcher.py" %*
if errorlevel 1 (
  echo O PDV nao iniciou ou foi encerrado com erro.
  pause
  exit /b 1
)
"""
README="""AnnA Commerce PDV - piloto portátil Windows (v0.2.54, frente de caixa otimizada)
================================================================
1. Extraia o ZIP COMPLETO em uma pasta local (não abra diretamente no ZIP).
2. Dê dois cliques em INICIAR-PDV.cmd.
3. Na primeira abertura, escolha Computador único, Servidor + caixa ou Somente caixa.
   Use CONFIGURAR-PDV.cmd para alterar a função posteriormente. Encerre a instalação anterior antes de alterar.
   Rede local exige IP privado e TLS previamente configurados pelo responsável.
   Mantenha a janela do terminal aberta quando operar como servidor.
4. Para encerrar, pressione Ctrl+C na janela do terminal. Para retomar, abra novamente.

Não é necessário instalar Python, Node, SQLite, servidor remoto ou usar internet.
Windows 10/11 compatível com a arquitetura do pacote; sistemas antigos sem suporte
não foram homologados. Use x64 para Windows 64 bits e x86 para Windows 32 bits.
O interpretador Python oficial é incluído na pasta runtime, com sua licença.
A dependência criptográfica PyCryptodome é incluída localmente com hash verificado.
O arquivo piloto padrão permanece em %USERPROFILE%\\.anna-gc-piloto\\pilot.sqlite.
Encerre totalmente o piloto anterior antes de abrir este. O mesmo banco é mantido;
a primeira abertura gera uma cópia consistente anterior à migração, sem sobrescrever
cópias antigas. O piloto antigo não deve ser reaberto sobre o banco atualizado. Nenhuma base é fornecida
no pacote e nenhuma venda ou configuração real é habilitada.

Se o servidor original falhar, use RECUPERAR-DADOS.cmd com a cópia criptografada e uma chave. Cria novo arquivo .sqlite protegido, sem iniciar ou sobrescrever o servidor antigo. A retomada exige conferência e autorização separada.

Somente dados fictícios; pagamentos e impressão são simulados/gerenciais.
O link privado do terminal é válido apenas para o processo local; não compartilhe.
Caso a porta 8787 esteja em uso, encerre a instância anterior normalmente.
A aplicação nunca deve ser exposta à internet pública. Rede local autorizada é opcional, com TLS e firewall restrito. Instalador candidato separado; assinatura de pacotes e homologação de hardware físico permanecem pendentes.

Origem Python: https://www.python.org/downloads/release/python-31411/
Código da aplicação: AnnA One, AnnA Commerce v0.2.54.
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
def crypto_wheel(arch,local_dir=None):
    url,expected=CRYPTO_WHEELS[arch]
    if local_dir is not None:raw=(local_dir/f'{arch}-crypto.whl').read_bytes()
    else:
        with urllib.request.urlopen(url,timeout=90) as r:raw=r.read(16*1024*1024)
    assert hashlib.sha256(raw).hexdigest()==expected,'SHA-256 da dependência criptográfica divergente'
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        assert z.testzip() is None
        for info in z.infolist():
            name=info.filename;parts=pathlib.PurePosixPath(name).parts
            assert parts and parts[0] in ('Crypto',f'pycryptodome-{CRYPTO_VERSION}.dist-info') and '..' not in parts and chr(92) not in name and not name.startswith('/')
            if name.endswith(('.pyd','.dll')):assert machine(z.read(name))==PROFILES[arch][2]
        assert 'Crypto/Signature/eddsa.py' in z.namelist()
    return raw,url,expected
def build(arch,output,local_dir=None):
    suffix,_,_=PROFILES[arch]
    url=f'https://www.python.org/ftp/python/{RUNTIME}/python-{RUNTIME}-embed-{suffix}.zip'
    if local_dir is not None:raw=(local_dir/f'{arch}.zip').read_bytes()
    else:
        with urllib.request.urlopen(url,timeout=90) as r:raw=r.read(32*1024*1024)
    digest=verify_runtime(raw,arch)
    crypto,crypto_url,crypto_sha=crypto_wheel(arch,local_dir)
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
        with zipfile.ZipFile(io.BytesIO(crypto)) as src:
            for n in src.namelist():
                if not n.endswith('/'):out.writestr(prefix+'app/'+n,src.read(n))
        for n in ('core.py','server.py','entitlement.py','recovery_tool.py','launcher.py','sync_lab.py','README.md','requirements-pilot.txt'):
            out.write(ROOT/n,prefix+'app/'+n)
        for n in sorted((ROOT/'web').glob('*')):
            if n.is_file():out.write(n,prefix+'app/web/'+n.name)
        for n in ('test_core.py','test_auto_materials.py','test_http.py','test_management.py','test_entitlement.py','test_recovery.py','test_acceptance.py','test_dual_checkout.py','test_scaled_checkout.py','test_launcher.py','test_crash_recovery.py','test_sync_lab.py','entitlement-vector.json','benchmark.py'):
            out.write(ROOT/'tests'/n,prefix+'app/tests/'+n)
        for n in ('MANUAL-OPERACIONAL.md','HOMOLOGACAO.md','HOMOLOGACAO-DOIS-PDVS.md','HOMOLOGACAO-MULTIPLOS-PDVS.md','ASSISTENTE-INSTALACAO.md','CONTINGENCIA-INTERRUPCAO.md','SINCRONIZACAO-LOJAS.md','PILOTO-NUVEM.md','CONTROLE-MASTER-SYNC.md','INTEGRACAO-OFICINA.md'):
            out.write(ROOT/'docs'/n,prefix+'docs/'+n)
        out.writestr(prefix+'INICIAR-PDV.cmd',LAUNCHER.replace('\n','\r\n').encode('ascii'))
        out.writestr(prefix+'CONFIGURAR-PDV.cmd',b'@echo off\r\ncall "%~dp0INICIAR-PDV.cmd" --configure\r\n')
        out.writestr(prefix+'RECUPERAR-DADOS.cmd',(LAUNCHER.replace('launcher.py','recovery_tool.py').replace('O PDV nao iniciou ou foi encerrado com erro.','Recuperacao nao concluida.')+'pause\n').replace('\n','\r\n').encode('ascii'))
        out.writestr(prefix+'LEIA-ME.txt',README.replace('\n','\r\n').encode('utf-8-sig'))
        out.writestr(prefix+'runtime/ORIGEM.json',json.dumps({'version':RUNTIME,'architecture':arch,'url':url,'sha256_upstream':digest,'crypto':{'version':CRYPTO_VERSION,'url':crypto_url,'sha256_upstream':crypto_sha},'note':'Somente python314._pth adaptado para app privada; restantes bytes preservados.'},ensure_ascii=False,indent=2))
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
