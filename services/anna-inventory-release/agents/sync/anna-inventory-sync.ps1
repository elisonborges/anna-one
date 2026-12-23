# AnnA Inventory - authorized per-device technical sync (Windows PowerShell 5.1+).
# No service installation, remote commands, username, IP, MAC, or software list upload.
[CmdletBinding()]
param([switch]$Configure,[ValidatePattern('^[A-Za-z0-9_-]{1,40}$')][string]$DeviceProfile='default')
$ErrorActionPreference='Stop'
$endpoint='https://anna-inventory-homolog.elisonborg.workers.dev/api/v1/device-reports'
$dir=Join-Path $env:LOCALAPPDATA 'AnnAInventorySync'
$configPath=Join-Path $dir ($DeviceProfile+'.json')
function Plain([Security.SecureString]$secret) {
 $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function PutText($data,[string]$key,$value) {
 if($null -eq $value){return};$v=([string]$value).Trim()
 if($v.Length -ge 1 -and $v.Length -le 200 -and $v -notmatch '[\x00-\x1f\x7f]'){$data[$key]=$v}
}
function PutNumber($data,[string]$key,$value,[double]$max,[bool]$integer=$false) {
 if($null -eq $value){return};try{$n=[double]$value}catch{return}
 if([double]::IsNaN($n) -or [double]::IsInfinity($n) -or $n -lt 0 -or $n -gt $max){return}
 if($integer -and $n -ne [math]::Truncate($n)){return};$data[$key]=[math]::Round($n,2)
}
if($Configure) {
 $kind=Read-Host 'Fonte (1 = Windows; 2 = AnnA Infra RC8)'
 if($kind -notin @('1','2')){throw 'Fonte invalida.'}
 $source=if($kind -eq '1'){'portable-windows'}else{'infra-rc8'}
 $infraPath=$null
 if($kind -eq '2'){
  $infraPath=Read-Host 'Caminho local do software-inventory.json do agente Infra'
  if(-not (Test-Path -LiteralPath $infraPath -PathType Leaf)){throw 'Arquivo local nao localizado.'}
 }
 $secret=Read-Host 'Cole a credencial exclusiva do ativo (entrada oculta)' -AsSecureString
 $plain=Plain $secret
 try{if($plain -cnotmatch '^invdev_[0-9a-f]{64}$'){throw 'Credencial invalida.'}}finally{$plain=$null}
 # ConvertFrom-SecureString on Windows uses DPAPI under the current Windows user.
 $cipher=$secret | ConvertFrom-SecureString
 New-Item -ItemType Directory -Path $dir -Force | Out-Null
 $temp=$configPath+'.tmp'
 [ordered]@{source=$source;infraPath=$infraPath;credential=$cipher} | ConvertTo-Json -Compress | Set-Content -LiteralPath $temp -Encoding UTF8
 Move-Item -LiteralPath $temp -Destination $configPath -Force
 Write-Output 'Configuracao local concluida. Execute novamente sem -Configure, com a mesma conta Windows.'
 return
}
if(-not (Test-Path -LiteralPath $configPath -PathType Leaf)){throw 'Configure primeiro usando -Configure.'}
$config=Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if($config.source -notin @('portable-windows','infra-rc8')){throw 'Configuracao invalida.'}
$secret=ConvertTo-SecureString $config.credential
$data=[ordered]@{}
$observedAt=[DateTime]::UtcNow.ToString('o')
if($config.source -eq 'portable-windows'){
 $computer=Get-CimInstance Win32_ComputerSystem
 $bios=Get-CimInstance Win32_BIOS
 $os=Get-CimInstance Win32_OperatingSystem
 $cpus=@(Get-CimInstance Win32_Processor)
 $disks=@(Get-CimInstance Win32_DiskDrive)
 PutText $data 'manufacturer' $computer.Manufacturer
 PutText $data 'model' $computer.Model
 PutText $data 'serial' $bios.SerialNumber
 if($null -ne $computer.TotalPhysicalMemory){PutNumber $data 'ramGiB' ([double]$computer.TotalPhysicalMemory/1GB) 1048576}
 if($cpus.Count -gt 0){PutText $data 'processor' $cpus[0].Name;PutNumber $data 'cores' (($cpus|Measure-Object NumberOfCores -Sum).Sum) 4096 $true;PutNumber $data 'logicalProcessors' (($cpus|Measure-Object NumberOfLogicalProcessors -Sum).Sum) 4096 $true}
 if($disks.Count -gt 0){PutNumber $data 'diskGiB' ((($disks|Measure-Object Size -Sum).Sum)/1GB) 104857600}
 PutText $data 'os' $os.Caption
 PutText $data 'osVersion' $os.Version
 PutText $data 'architecture' $os.OSArchitecture
}else{
 # The existing RC8 agent writes this local file when an authorized software
 # inventory is requested. Only the count, free space and original date leave this machine.
 $file=Get-Item -LiteralPath $config.infraPath
 if($file.Length -gt 10MB){throw 'Relatorio Infra excede limite.'}
 $i=Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
 $observedAt=([DateTimeOffset]::Parse([string]$i.checkedAt)).UtcDateTime.ToString('o')
 PutNumber $data 'programCount' $i.programCount 300 $true
 PutNumber $data 'freeDiskGiB' $i.freeDiskGb 104857600
 if(-not ($data.Contains('programCount') -or $data.Contains('freeDiskGiB'))){throw 'Nenhuma coleta Infra valida.'}
}
if($data.Count -eq 0){throw 'Nenhum dado tecnico permitido encontrado.'}
$payload=[ordered]@{source=[string]$config.source;observedAt=$observedAt;data=$data}|ConvertTo-Json -Compress -Depth 4
$plain=Plain $secret
try{
 if($plain -cnotmatch '^invdev_[0-9a-f]{64}$'){throw 'Credencial invalida.'}
 [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
 # Fixed HTTPS origin, no redirects and no logging of credential or body.
 $response=Invoke-RestMethod -Uri $endpoint -Method Post -Headers @{Authorization=('Bearer '+$plain)} -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($payload)) -MaximumRedirection 0 -TimeoutSec 30
 if($response.status -notin @('recorded','already_recorded')){throw 'Resposta inesperada.'}
 Write-Output ('Sincronizacao concluida: '+$response.status)
}catch{
 Write-Error 'Sincronizacao nao confirmada. Verifique conectividade, validade da credencial e liberacao institucional. Nao compartilhe o segredo.'
}finally{$plain=$null;$secret.Dispose()}
