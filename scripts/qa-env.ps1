<#
  qa-env.ps1 - Levanta el entorno de verificación con puertos fijos.

  Uso:
    .\scripts\qa-env.ps1              # arranca todo, crea/mapea los fixtures e imprime el link
    .\scripts\qa-env.ps1 -NoMap       # arranca sin re-mapear (más rápido si no cambió código)
    .\scripts\qa-env.ps1 -Rebuild     # fuerza next build antes de arrancar
    .\scripts\qa-env.ps1 -Stop        # baja solo lo que este script levantó
    .\scripts\qa-env.ps1 -Status      # dice qué está arriba

  Reglas:
    - Puertos fijos y verificados: si uno está tomado, falla y dice quién lo tiene.
    - -Stop mata solo los PIDs que levantó, nunca por puerto: matar por puerto puede
      bajarse el :3000 de otra sesión.
    - No instala dependencias ni migra nada.
    - El demo de qa-demo-shop se levanta solo si QA_DEMO_ROOT apunta a su carpeta.
      Sin esa variable los cuatro links de los fixtures funcionan igual.
#>
param(
  [switch]$Stop,
  [switch]$Status,
  [switch]$Rebuild,
  [switch]$NoMap,
  [switch]$SkipDemo,
  # No crea ni mapea los proyectos de fixture: la app y los servidores quedan
  # arriba y el humano conecta la carpeta como en un uso real.
  [switch]$NoProjects
)

# Native commands (node, npm) write progress to stderr: with "Stop" PowerShell
# turns that into a terminating error. Every failure is checked explicitly.
$ErrorActionPreference = "Continue"

$root = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $root ".qa-env.json"
$appPort = 3110
$demoPort = 3200
$dbPort = 5432
$fixtures = @(
  @{ name = "interacciones"; port = 3314 },
  @{ name = "teclado-tapado"; port = 3316 },
  @{ name = "huecos"; port = 3319 }
)
# The demo lives outside this repo, so its location is configuration, not a
# constant: on another machine the path does not exist and hardcoding it would
# fail silently. Without QA_DEMO_ROOT the four fixture links still work.
$demoRoot = $env:QA_DEMO_ROOT

function Get-State {
  if (Test-Path $statePath) {
    try { return Get-Content $statePath -Raw | ConvertFrom-Json } catch { }
  }
  return [pscustomobject]@{ pids = @(); projects = @{} }
}

function Save-State($state) {
  $state | ConvertTo-Json -Depth 5 | Set-Content $statePath -Encoding utf8
}

function Test-Port([int]$port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Get-PortOwner([int]$port) {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { return "libre" }
  $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue).CommandLine
  return "PID $($conn.OwningProcess) · $cmd"
}

function Wait-Health([string]$url, [int]$timeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
      if ($response.StatusCode -eq 200) { return $true }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Wait-Port([int]$port, [int]$timeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $port) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Stop-Env($state) {
  $stopped = 0
  foreach ($pidValue in @($state.pids)) {
    if (-not $pidValue) { continue }
    Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
    $stopped += 1
  }
  Remove-Item $statePath -ErrorAction SilentlyContinue
  Write-Host "Bajados $stopped proceso(s) de este entorno." -ForegroundColor Green
}

function Show-Status($state) {
  Write-Host "Postgres   :$dbPort  -> $(Get-PortOwner $dbPort)"
  Write-Host "App        :$appPort  -> $(Get-PortOwner $appPort)"
  foreach ($fixture in $fixtures) { Write-Host "Fixture $(($fixture.name).PadRight(14)) :$($fixture.port) -> $(Get-PortOwner $fixture.port)" }
  Write-Host "Demo       :$demoPort  -> $(Get-PortOwner $demoPort)"
  Write-Host "Estado guardado: $(if (Test-Path $statePath) { 'sí' } else { 'no' })"
}

$state = Get-State

if ($Stop) { Stop-Env $state; return }
if ($Status) { Show-Status $state; return }

# --- Puertos -------------------------------------------------------------
$taken = @()
foreach ($port in @($appPort, $demoPort) + ($fixtures | ForEach-Object { $_.port })) {
  if (Test-Port $port) { $taken += "  :$port -> $(Get-PortOwner $port)" }
}
if ($taken.Count -gt 0 -and -not (Test-Path $statePath)) {
  Write-Host "ROJO: hay puertos ocupados y no los levantó este script:" -ForegroundColor Red
  $taken | ForEach-Object { Write-Host $_ }
  Write-Host "Corré .\scripts\qa-env.ps1 -Stop si son de una corrida anterior, o cerrá ese proceso."
  exit 1
}

if (-not (Test-Path (Join-Path $root ".env.local"))) {
  Write-Host "ROJO: falta .env.local en $root (copiá .env.example y poné DATABASE_URL)." -ForegroundColor Red
  exit 1
}

# --- Build ---------------------------------------------------------------
$buildId = Join-Path $root ".next\BUILD_ID"
if ($Rebuild -or -not (Test-Path $buildId)) {
  Write-Host "Compilando (next build)..." -ForegroundColor Cyan
  Push-Location $root
  try {
    & npm run build | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Host "ROJO: next build falló." -ForegroundColor Red; exit 1 }
  } finally { Pop-Location }
}

$pids = @()
function Start-Node([string]$workdir, [string[]]$arguments, [string]$label) {
  $process = Start-Process -FilePath "node" -ArgumentList $arguments -WorkingDirectory $workdir -PassThru -WindowStyle Hidden
  $script:pids += $process.Id
  Write-Host "  $label (PID $($process.Id))" -ForegroundColor DarkGray
  return $process
}

# --- Procesos ------------------------------------------------------------
Write-Host "Levantando el entorno..." -ForegroundColor Cyan

# The app cannot answer /api/health without its database, and requiring a
# second terminal for `npm run db` was the ceremony this script exists to kill.
# A Postgres already listening is reused: it may be another session's.
if (-not (Test-Port $dbPort)) {
  Start-Node $root @("scripts/dev-db.mjs") "db embedded-postgres :$dbPort" | Out-Null
  if (-not (Wait-Port $dbPort 45)) {
    Write-Host "ROJO: Postgres no respondió en :$dbPort." -ForegroundColor Red
    foreach ($pidValue in $pids) { Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue }
    exit 1
  }
} else {
  Write-Host "  db: :$dbPort ya estaba arriba, se reutiliza" -ForegroundColor DarkGray
}

Start-Node $root @("node_modules/next/dist/bin/next", "start", "-p", "$appPort") "app next start :$appPort" | Out-Null

foreach ($fixture in $fixtures) {
  Start-Node $root @("tests/fixtures/serve.mjs", $fixture.name, "$($fixture.port)") "fixture $($fixture.name) :$($fixture.port)" | Out-Null
}

if (-not $SkipDemo) {
  if (-not $demoRoot -or -not (Test-Path $demoRoot)) {
    Write-Host "  demo: sin QA_DEMO_ROOT, se omite (los fixtures alcanzan)" -ForegroundColor DarkGray
  } else {
    Start-Node $demoRoot @("node_modules/next/dist/bin/next", "dev", "-p", "$demoPort") "demo qa-demo-shop :$demoPort" | Out-Null
  }
}

$state = [pscustomobject]@{ pids = $pids; projects = $state.projects }
Save-State $state

if (-not (Wait-Health "http://127.0.0.1:$appPort/api/health" 60)) {
  Write-Host "ROJO: la app no respondió en /api/health. Revisá DATABASE_URL y que Postgres esté arriba." -ForegroundColor Red
  Stop-Env $state
  exit 1
}
Write-Host "App lista." -ForegroundColor Green

# --- Proyectos de fixture ------------------------------------------------
if ($NoProjects) {
  Write-Host ""
  Write-Host "Entorno listo sin proyectos precargados. Conectá la carpeta en la app:" -ForegroundColor Green
  Write-Host "  http://127.0.0.1:$appPort"
  foreach ($fixture in $fixtures) {
    Write-Host ("  {0,-18} carpeta {1}  ·  baseUrl http://127.0.0.1:{2}" -f $fixture.name, (Join-Path $root "tests\fixtures\$($fixture.name)"), $fixture.port)
  }
  Write-Host ""
  Write-Host "Para bajar todo: .\scripts\qa-env.ps1 -Stop" -ForegroundColor DarkGray
  return
}

function Find-ProjectId([string]$name) {
  $projects = (Invoke-RestMethod -Uri "http://127.0.0.1:$appPort/api/projects" -TimeoutSec 30).projects
  $match = $projects | Where-Object { $_.name -eq $name } | Select-Object -First 1
  if ($match) { return [int]$match.id }
  return $null
}

$links = @()
foreach ($fixture in $fixtures) {
  $projectName = "QA · $($fixture.name)"
  $existingId = Find-ProjectId $projectName
  if (-not $existingId -and $state.projects.$projectName) { $existingId = [int]$state.projects.$projectName }

  if ($existingId) {
    $projectId = $existingId
    Write-Host "  proyecto '$projectName' ya existe (id $projectId)" -ForegroundColor DarkGray
  } else {
    $body = @{
      name = $projectName
      rootPath = (Join-Path $root "tests\fixtures\$($fixture.name)")
      baseUrl = "http://127.0.0.1:$($fixture.port)"
      framework = "HTML estático"
    } | ConvertTo-Json
    $created = Invoke-RestMethod -Uri "http://127.0.0.1:$appPort/api/projects" -Method POST -ContentType "application/json" -Body $body -TimeoutSec 300
    $projectId = [int]$created.project.id
    Write-Host "  proyecto '$projectName' creado (id $projectId)" -ForegroundColor DarkGray
  }
  $state.projects | Add-Member -NotePropertyName $projectName -NotePropertyValue $projectId -Force
  $links += @{ name = $projectName; id = $projectId }
}

Save-State $state

if (-not $NoMap) {
  foreach ($link in $links) {
    Write-Host "  mapeando $($link.name)..." -ForegroundColor DarkGray
    try {
      Invoke-RestMethod -Uri "http://127.0.0.1:$appPort/api/projects/$($link.id)/map" -Method POST -ContentType "application/json" -Body "{}" -TimeoutSec 600 | Out-Null
    } catch {
      Write-Host "  aviso: el mapeo de $($link.name) falló: $($_.Exception.Message)" -ForegroundColor Yellow
    }
  }
}

$demoId = Find-ProjectId "sito seiji prueba"
if ($demoId) { $links += @{ name = "sito seiji prueba (demo)"; id = $demoId } }

Write-Host ""
Write-Host "Entorno listo. Un link por prueba:" -ForegroundColor Green
foreach ($link in $links) {
  Write-Host ("  {0,-32} http://127.0.0.1:{1}/?project={2}" -f $link.name, $appPort, $link.id)
}
Write-Host ""
Write-Host "Para bajar todo: .\scripts\qa-env.ps1 -Stop" -ForegroundColor DarkGray
