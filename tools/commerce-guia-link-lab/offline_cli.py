"""Laboratory-only local file exchange; never installed as part of PDV."""
import argparse
from pathlib import Path
from protocol import make_proof, LIMIT, Rejected
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

def read_limited(path, limit=LIMIT):
    with Path(path).open("rb") as f:
        data=f.read(limit+1)
    if len(data)>limit: raise Rejected("file-size")
    return data

def main():
    parser=argparse.ArgumentParser(description="Laboratório fictício de prova offline Commerce–Guia")
    for arg in ("challenge","license","local-key","authority-key","license-authority-key","output"):
        parser.add_argument("--"+arg,required=True)
    parser.add_argument("--confirm-lab-admin",action="store_true")
    args=parser.parse_args()
    # Fixed raw key format. The operator supplies temporary lab fixtures only.
    # Physical Windows key protection is deliberately NOT implemented here.
    try:
        proof=make_proof(read_limited(args.challenge),Ed25519PrivateKey.from_private_bytes(read_limited(args.local_key,32)),
          Ed25519PublicKey.from_public_bytes(read_limited(args.authority_key,32)),read_limited(args.license),
          Ed25519PublicKey.from_public_bytes(read_limited(args.license_authority_key,32)),admin_confirmed=args.confirm_lab_admin)
        with Path(args.output).open("xb") as f:f.write(proof)
    except (Rejected,ValueError,OSError) as exc:
        parser.exit(1,"Prova de laboratório recusada.\n")
    print("Prova fictícia criada. Nenhum vínculo foi ativado.")
if __name__=="__main__":main()
