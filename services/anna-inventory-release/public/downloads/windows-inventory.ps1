# AnnA Inventory — P1 portable collector (Windows, local preview only).
# Does not install a service, scan the network, collect usernames, or send data.
param([Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference='Stop'
$computer=Get-CimInstance Win32_ComputerSystem
$bios=Get-CimInstance Win32_BIOS
$os=Get-CimInstance Win32_OperatingSystem
$cpu=@(Get-CimInstance Win32_Processor | ForEach-Object {
  [ordered]@{name=$_.Name;cores=$_.NumberOfCores;logicalProcessors=$_.NumberOfLogicalProcessors}
})
$disk=@(Get-CimInstance Win32_DiskDrive | ForEach-Object {
  [ordered]@{model=$_.Model;bytes=$_.Size;interface=$_.InterfaceType}
})
$report=[ordered]@{
  schemaVersion='1.0'
  source='portable-windows'
  observedAt=[DateTime]::UtcNow.ToString('o')
  hardware=[ordered]@{manufacturer=$computer.Manufacturer;model=$computer.Model;serial=$bios.SerialNumber;ramBytes=$computer.TotalPhysicalMemory;processors=$cpu;disks=$disk}
  operatingSystem=[ordered]@{name=$os.Caption;version=$os.Version;architecture=$os.OSArchitecture}
}
$report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
Write-Output 'Relatorio local criado. Revise o arquivo antes de qualquer compartilhamento.'

