"""RSA-OAEP / AES-GCM two-custodian envelope, interoperable with AnnA Agenda browser."""
from pathlib import Path
import base64, hashlib, json, os, secrets, shutil, struct, re
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import backup

MAGIC=b"ANNA-RECOVERY-2\n"
ITER=600000
HEAD_MAX=16384
KEY_MAX=16384
def digest(path):return backup.digest(path)
def b64(data):return base64.b64encode(data).decode("ascii")
def un64(s):return base64.b64decode(s,validate=True)
def kid_ok(s):return isinstance(s,str) and re.fullmatch(r"[a-f0-9]{64}",s)
def key_aad(kid):return ("ANNA-RECOVERY-KEY-2:"+kid).encode()
def label(kind,sha):return ("ANNA-RECOVERY-2:"+kind+":"+sha).encode()
def oaep(kind,sha):return padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=label(kind,sha))
def derive(passphrase,salt):
    if not isinstance(passphrase,str) or not 14<=len(passphrase)<=512:raise ValueError("Senha deve ter de 14 a 512 caracteres.")
    return PBKDF2HMAC(algorithm=hashes.SHA256(),length=32,salt=salt,iterations=ITER).derive(passphrase.encode())
def read_json(path):
    path=Path(path)
    if not 0<path.stat().st_size<=KEY_MAX:raise ValueError("Arquivo de chave inválido.")
    return json.loads(path.read_text(encoding="utf-8"))
def create_pair(passphrase,public_path,private_path):
    if Path(public_path).resolve()==Path(private_path).resolve() or Path(public_path).exists() or Path(private_path).exists():
        raise ValueError("Os dois arquivos devem ser novos e distintos.")
    key=rsa.generate_private_key(public_exponent=65537,key_size=3072)
    spki=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    kid=hashlib.sha256(spki).hexdigest();salt=secrets.token_bytes(16);iv=secrets.token_bytes(12)
    raw=key.private_bytes(serialization.Encoding.DER,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
    cipher=AESGCM(derive(passphrase,salt)).encrypt(iv,raw,key_aad(kid))
    with backup.private_file(private_path) as f:
        f.write(json.dumps({"format":2,"type":"anna-recovery-private","kid":kid,"iterations":ITER,"salt":b64(salt),"iv":b64(iv),"ciphertext":b64(cipher)}).encode());f.flush();os.fsync(f.fileno())
    with backup.private_file(public_path) as f:
        f.write(json.dumps({"format":2,"type":"anna-recovery-public","kid":kid,"spki":b64(spki)}).encode());f.flush();os.fsync(f.fileno())
    return kid
def read_public(path):
    try:
        j=read_json(path)
        if j["format"]!=2 or j["type"]!="anna-recovery-public" or not kid_ok(j["kid"]):raise ValueError
        data=un64(j["spki"])
        if hashlib.sha256(data).hexdigest()!=j["kid"]:raise ValueError
        key=serialization.load_der_public_key(data)
        if not isinstance(key,rsa.RSAPublicKey) or key.key_size!=3072:raise ValueError
        return j["kid"],key
    except Exception:raise ValueError("Chave pública inválida.") from None
def read_private(path,passphrase):
    try:
        j=read_json(path)
        if j["format"]!=2 or j["type"]!="anna-recovery-private" or j["iterations"]!=ITER or not kid_ok(j["kid"]):raise ValueError
        salt,iv=un64(j["salt"]),un64(j["iv"])
        if len(salt)!=16 or len(iv)!=12:raise ValueError
        raw=AESGCM(derive(passphrase,salt)).decrypt(iv,un64(j["ciphertext"]),key_aad(j["kid"]))
        key=serialization.load_der_private_key(raw,password=None)
        if not isinstance(key,rsa.RSAPrivateKey) or key.key_size!=3072:raise ValueError
        spki=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
        if hashlib.sha256(spki).hexdigest()!=j["kid"]:raise ValueError
        return j["kid"],key
    except Exception:raise ValueError("Senha incorreta ou chave privada inválida.") from None
def recipients(public_paths):
    if len(public_paths)!=2:raise ValueError("Informe duas chaves públicas independentes.")
    keys=[read_public(p) for p in public_paths]
    if keys[0][0]==keys[1][0]:raise ValueError("As duas chaves públicas devem ser diferentes.")
    return keys
def wrap(inner,destination,dek,kind,public_paths):
    if len(dek)!=32 or kind not in ("database","agenda-year"):raise ValueError("Formato inválido.")
    keys=recipients(public_paths);sha=digest(inner)
    h={"format":2,"algorithm":"RSA-OAEP-256","kind":kind,"payload_sha256":sha,"recipients":[{"kid":k,"wrapped_key":b64(key.encrypt(dek,oaep(kind,sha)))} for k,key in keys]}
    raw=json.dumps(h,separators=(",",":")).encode()
    with backup.private_file(destination) as out,open(inner,"rb") as source:
        out.write(MAGIC+struct.pack(">I",len(raw))+raw);shutil.copyfileobj(source,out,backup.CHUNK);out.flush();os.fsync(out.fileno())
    return [k for k,_ in keys]
def unwrap(source,inner,private_path,passphrase,expected_kind=None):
    with open(source,"rb") as f:
        if f.read(len(MAGIC))!=MAGIC:raise ValueError("Formato de envelope inválido; arquivos antigos usam backup.py.")
        try:
            n=struct.unpack(">I",f.read(4))[0]
            if not 1<=n<=HEAD_MAX:raise ValueError
            h=json.loads(f.read(n));kind=h["kind"];sha=h["payload_sha256"];slots=h["recipients"]
            if h["format"]!=2 or h["algorithm"]!="RSA-OAEP-256" or kind not in ("database","agenda-year") or (expected_kind and kind!=expected_kind) or not kid_ok(sha) or len(slots)!=2 or not all(kid_ok(s["kid"]) for s in slots) or slots[0]["kid"]==slots[1]["kid"]:raise ValueError
        except Exception:raise ValueError("Manifesto do envelope inválido.") from None
        kid,key=read_private(private_path,passphrase);slot=next((s for s in slots if s["kid"]==kid),None)
        if not slot:raise ValueError("Chave não é destinatária deste pacote.")
        try:dek=key.decrypt(un64(slot["wrapped_key"]),oaep(kind,sha))
        except Exception:raise ValueError("Não foi possível recuperar a chave do pacote.") from None
        if len(dek)!=32:raise ValueError("Chave de conteúdo inválida.")
        with backup.private_file(inner) as out:shutil.copyfileobj(f,out,backup.CHUNK)
        if digest(inner)!=sha:
            Path(inner).unlink()
            raise ValueError("Pacote adulterado ou incompleto.")
    return dek,kind
