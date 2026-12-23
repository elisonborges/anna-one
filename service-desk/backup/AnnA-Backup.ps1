# AnnA Service Desk — execução local. Nenhum segredo é enviado ao chat.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { Write-Host 'Instale Python 3 e o cliente PostgreSQL compatível antes de continuar.'; exit 1 }
python -c "import cryptography" 2>$null
if ($LASTEXITCODE -ne 0) { Write-Host 'Instale a dependência: python -m pip install cryptography'; exit 1 }
Write-Host 'AnnA Service Desk | Backup e recuperação'
Write-Host '1) Criar chave independente   2) Criar backup   3) Verificar   4) Restaurar em banco isolado'
$Choice = Read-Host 'Opção'
switch ($Choice) {
 '1' { $out=Read-Host 'Caminho do novo arquivo de chave'; python backup.py keygen "$out" }
 '2' { $m=Read-Host 'Arquivo da chave Master'; $a=Read-Host 'Arquivo da chave Administrador'; $out=Read-Host 'Arquivo .sdenc no HD externo ou computador institucional'; python backup.py backup --master-key "$m" --admin-key "$a" --out "$out" }
 '3' { $archive=Read-Host 'Arquivo .sdenc'; $k=Read-Host 'Sua chave'; python backup.py verify "$archive" --key "$k" }
 '4' { $archive=Read-Host 'Arquivo .sdenc'; $k=Read-Host 'Sua chave'; $db=Read-Host 'Nome do banco descartável, diferente do original'; Write-Host 'Nenhum banco existente será apagado; schema ocupado será recusado.'; $confirm=Read-Host "Digite RESTAURAR $db"; python backup.py restore "$archive" --key "$k" --confirm "$confirm" }
 default { Write-Host 'Operação cancelada.' }
}
if ($LASTEXITCODE -ne 0) { Write-Host 'Operação não concluída. Leia o retorno acima.'; exit 1 }
