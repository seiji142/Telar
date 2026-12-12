<#
  qa-lib.ps1 - Utilidades compartidas por los dos entornos.

  qa-env.ps1   levanta el entorno de DESARROLLO (app 3110, fixtures, demo).
  qa-test.ps1  levanta el entorno de TEST (app 3300, base 5433, catálogo).

  Estas funciones existían duplicadas dentro de qa-env.ps1. La copia garantiza
  que en tres meses alguien arregle un bug en uno y no en el otro, así que viven
  acá y los dos scripts hacen dot-source.

  Reglas que no se negocian:
    - Nunca matar por puerto: matar por puerto puede bajarse el :3000 de otra
      sesión. `Stop-QaEnv` mata solo los PIDs que el script guardó.
    - Un puerto ocupado se reporta con PID y comando; no se elige otro en
      silencio (rompería las filas `baseUrl` de la base y los links del registro
      de issues).
#>

# Windows PowerShell 5.1 escribe con la code page del sistema, así que un acento
# sale como "Ã³" en la consola y en cualquier log capturado. Los scripts van en
# UTF-8 con BOM (para que 5.1 los lea bien) y la salida se fija acá.
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

function Test-QaPort([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Get-QaPortOwner([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { return "libre" }
  $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue).CommandLine
  return "PID $($conn.OwningProcess) · $cmd"
}

function Wait-QaHealth([string]$Url, [int]$TimeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200) { return $true }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Wait-QaPort([int]$Port, [int]$TimeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-QaPort $Port) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Get-QaState([string]$Path) {
  if (Test-Path $Path) {
    try { return Get-Content $Path -Raw | ConvertFrom-Json } catch { }
  }
  return [pscustomobject]@{ pids = @(); projects = @{}; sha = "" }
}

function Save-QaState($State, [string]$Path) {
  $State | ConvertTo-Json -Depth 6 | Set-Content $Path -Encoding utf8
}

function Stop-QaEnv($State, [string]$Path) {
  $stopped = 0
  foreach ($pidValue in @($State.pids)) {
    if (-not $pidValue) { continue }
    Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
    $stopped += 1
  }
  Remove-Item $Path -ErrorAction SilentlyContinue
  Write-Host "Bajados $stopped proceso(s) de este entorno." -ForegroundColor Green
}

<#
  Falla si alguno de los puertos del entorno está tomado: lo que queda arriba
  después de bajar lo propio es de otro proceso, y elegir otro puerto en
  silencio rompería las filas `baseUrl` y los links del registro de issues.
#>
function Assert-QaPortsFree([int[]]$Ports) {
  $taken = @()
  foreach ($port in $Ports) {
    if (-not (Test-QaPort $port)) { continue }
    $taken += "  :$port -> $(Get-QaPortOwner $port)"
  }
  if ($taken.Count -eq 0) { return $true }
  Write-Host "ROJO: hay puertos ocupados y no los levantó este script:" -ForegroundColor Red
  $taken | ForEach-Object { Write-Host $_ }
  Write-Host "Corré el mismo script con -Stop si son de una corrida anterior, o cerrá ese proceso."
  return $false
}
