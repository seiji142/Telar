<#
  qa-lib.ps1 - Utilidades compartidas por los dos entornos.

  qa-env.ps1   levanta el entorno de DESARROLLO (app 3110, fixtures, demo).
  qa-test.ps1  levanta el entorno de TEST (app 3300, base 5433, catálogo).

  Estas funciones existían duplicadas dentro de qa-env.ps1. La copia garantiza
  que en tres meses alguien arregle un bug en uno y no en el otro, así que viven
  acá y los dos scripts hacen dot-source.

  Reglas que no se negocian:
    - Nunca matar por puerto: matar por puerto puede bajarse el :3000 de otra
      sesión. `Stop-QaEnv` mata solo los PIDs que el script guardó y sus
      descendientes directos (para no dejar hijos huérfanos como el
      `start-server.js` de `next dev`), nunca un proceso buscado por puerto.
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

<# Devuelve los PIDs registrados y todos sus descendientes vivos. Se consulta el
    árbol antes de matar: si se mata primero al padre, el hijo queda huérfano y
    con el PPID reasignado. #>
function Get-QaProcessTreeIds([object[]]$RootIds) {
  $seen = @{}
  $ordered = New-Object System.Collections.ArrayList
  $queue = New-Object System.Collections.Queue
  foreach ($value in @($RootIds)) {
    if (-not $value) { continue }
    $id = 0
    if (-not [int]::TryParse([string]$value, [ref]$id)) { continue }
    if (-not $seen.ContainsKey($id)) {
      $seen[$id] = $true
      $queue.Enqueue($id)
    }
  }
  while ($queue.Count -gt 0) {
    $current = [int]$queue.Dequeue()
    [void]$ordered.Add($current)
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$current" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
      $childId = [int]$child.ProcessId
      if ($childId -gt 0 -and -not $seen.ContainsKey($childId)) {
        $seen[$childId] = $true
        $queue.Enqueue($childId)
      }
    }
  }
  return @($ordered.ToArray())
}

function Stop-QaEnv($State, [string]$Path, [int[]]$WaitPorts = @()) {
  $rootIds = @()
  if ($State -and $State.PSObject.Properties.Name -contains "pids") {
    $rootIds = @($State.pids | Where-Object { $_ })
  }
  $allIds = @(Get-QaProcessTreeIds $rootIds)
  $stopped = 0
  # Primero los raíces para que no reaparezcan hijos; después el resto del árbol.
  $orderedIds = @($rootIds) + @($allIds | Where-Object { $rootIds -notcontains $_ })
  $uniqueIds = @($orderedIds | ForEach-Object { [int]$_ } | Select-Object -Unique)
  foreach ($id in $uniqueIds) {
    if (-not (Get-Process -Id $id -ErrorAction SilentlyContinue)) { continue }
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    $stopped += 1
  }

  if ($uniqueIds.Count -gt 0) {
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
      $alive = @($uniqueIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
      if ($alive.Count -eq 0) { break }
      Start-Sleep -Milliseconds 200
    }
  }

  $ports = @()
  if ($State -and $State.PSObject.Properties.Name -contains "ports") {
    $ports += @($State.ports)
  }
  $ports += @($WaitPorts)
  $ports = @($ports | Where-Object { $_ } | ForEach-Object { [int]$_ } | Select-Object -Unique)
  if ($ports.Count -gt 0) {
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
      $busy = @($ports | Where-Object { Test-QaPort ([int]$_) })
      if ($busy.Count -eq 0) { break }
      Start-Sleep -Milliseconds 300
    }
    $stillBusy = @($ports | Where-Object { Test-QaPort ([int]$_) })
    if ($stillBusy.Count -gt 0) {
      Write-Host "  aviso: puertos que siguen ocupados tras -Stop:" -ForegroundColor Yellow
      foreach ($port in $stillBusy) {
        Write-Host ("    :{0} -> {1}" -f $port, (Get-QaPortOwner ([int]$port))) -ForegroundColor Yellow
      }
    }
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
