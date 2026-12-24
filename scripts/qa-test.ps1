<#
  qa-test.ps1 - Entorno de TEST único, con URL fija y catálogo de proyectos.

  Uso:
    .\scripts\qa-test.ps1                 # deploy completo (clona/actualiza, compila, levanta, mapea)
    .\scripts\qa-test.ps1 -Ref main       # sirve main en vez de develop
    .\scripts\qa-test.ps1 -Status         # qué está arriba, qué revisión, qué targets/proyectos
    .\scripts\qa-test.ps1 -Stop           # baja solo lo que este script levantó (y sus hijos)
    .\scripts\qa-test.ps1 -Prune          # borra proyectos cuya carpeta ya no existe
    .\scripts\qa-test.ps1 -NoMap          # registra pero no re-mapea
    .\scripts\qa-test.ps1 -Force          # permite árbol sucio y re-crear proyectos con ruta distinta

  Reglas:
    - La URL es fija: http://127.0.0.1:3300 . La revisión que sirve se imprime al final.
    - Puertos propios (3300 app, 5433 Postgres, y los puertos de los targets del
      catálogo: 3301 demo, 3320-3329 fixtures/seguridad): se derivan de
      qa/projects.json y no se pisan con el bloque de desarrollo
      (3110/3200/3314/3316/3319/5432).
    - Base propia en su propio cluster (`app_db_test` en :5433): -Stop del test no
      puede tumbar el Postgres de desarrollo.
    - Nunca mata por puerto: -Stop baja solo los PIDs que guardó (y sus
      descendientes vivos).
    - El catálogo (`qa/projects.json` de la revisión desplegada) es la fuente de
      qué se testea; el catálogo local solo puede pisar slugs ya declarados.
    - Los targets con `setup` son copias mutables en <QA_TEST_ROOT>\targets\<slug>
      que se recrean/resetean en cada deploy desde el fixture versionado.
#>
param(
  [string]$Root = $env:QA_TEST_ROOT,
  [string]$Ref = "develop",
  [switch]$Status,
  [switch]$Stop,
  [switch]$Prune,
  [switch]$NoMap,
  [switch]$Force
)

# Los comandos nativos (git, npm, node) escriben progreso en stderr: con "Stop"
# PowerShell lo convertiría en error terminante. Cada fallo se chequea explícito.
$ErrorActionPreference = "Continue"

. (Join-Path $PSScriptRoot "qa-lib.ps1")

if (-not $Root) { $Root = "C:\dev\qa-test" }
$Root = [System.IO.Path]::GetFullPath($Root)
# Expand-QaValue y los args de serve resuelven ${QA_TEST_ROOT} contra esta corrida.
$env:QA_TEST_ROOT = $Root
$appDir = Join-Path $Root "app"
$logsDir = Join-Path $Root "logs"
$statePath = Join-Path $Root ".qa-env.json"
$localCatalogPath = Join-Path $Root "projects.json"
$targetsRoot = Join-Path $Root "targets"
$repoRoot = Split-Path -Parent $PSScriptRoot

$appPort = 3300
$dbPort = 5433
$dbName = "app_db_test"
$dbUrl = "postgresql://postgres:postgres@127.0.0.1:$dbPort/$dbName"

function Write-Step([string]$Text) { Write-Host $Text -ForegroundColor Cyan }
function Write-Dim([string]$Text) { Write-Host "  $Text" -ForegroundColor DarkGray }
function Write-Warn([string]$Text) { Write-Host "  aviso: $Text" -ForegroundColor Yellow }

<#
  Enlaza el TypeScript del checkout dentro de un target que vive en el propio
  checkout. El gate compila con el compilador del proyecto auditado (nunca el de
  Telar), así que sin este link el veredicto sería "skipped ·
  sin-typescript-instalado". Un target fuera del checkout no se toca jamás: los
  targets mutables usan `setup.copyTypescript` (copia versionada en su propio
  git), no este enlace.
#>
function Add-QaTypescriptLink([string]$Name, [string]$TargetRoot, [string]$CheckoutRoot) {
  $root = [System.IO.Path]::GetFullPath($TargetRoot)
  $checkout = [System.IO.Path]::GetFullPath($CheckoutRoot)
  if (-not $root.StartsWith($checkout, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Warn "'$Name' declara linkTypescript pero vive fuera del checkout; no se toca"
    return
  }
  $link = Join-Path $root "node_modules\typescript"
  if (Test-Path $link) { return }
  $source = Join-Path $checkout "node_modules\typescript"
  if (-not (Test-Path $source)) {
    Write-Warn "no hay '$source' para enlazar en '$Name'; el gate dirá sin-typescript-instalado"
    return
  }
  New-Item -ItemType Directory -Force -Path (Join-Path $root "node_modules") | Out-Null
  New-Item -ItemType Junction -Path $link -Target $source | Out-Null
  Write-Dim "typescript del checkout enlazado en '$Name' para el gate"
}

<#
  La API del producto devuelve JSON sin `charset`, y PowerShell 5.1 lo decodifica
  como Latin-1: "QA · x" llega como "QA Â· x". El script compara ese nombre con
  el del catálogo, no coincide, y crea un proyecto duplicado. Por eso la
  respuesta se decodifica UTF-8 a mano desde los bytes.
#>
function Invoke-QaApi([string]$Uri, [string]$Method = "GET", $Payload = $null, [int]$TimeoutSec = 60) {
  $request = @{ Uri = $Uri; Method = $Method; UseBasicParsing = $true; TimeoutSec = $TimeoutSec }
  if ($null -ne $Payload) {
    $json = $Payload | ConvertTo-Json -Depth 5
    $request.ContentType = "application/json; charset=utf-8"
    $request.Body = [System.Text.Encoding]::UTF8.GetBytes($json)
  }
  $response = Invoke-WebRequest @request
  $bytes = $response.RawContentStream.ToArray()
  if (-not $bytes -or $bytes.Length -eq 0) { return $null }
  return ([System.Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json)
}

# --- Expansión de ${VAR} -----------------------------------------------------
# Un catálogo declara rutas que dependen de la máquina (${QA_DEMO_ROOT}). Una
# variable sin definir NO se convierte en una ruta inventada: el target se
# saltea con aviso, porque "no configurado acá" no es lo mismo que "borrado".
function Expand-QaValue([string]$Value) {
  if ([string]::IsNullOrEmpty($Value)) { return $Value }
  return [regex]::Replace($Value, '\$\{([A-Za-z_][A-Za-z0-9_]*)\}', {
      param($match)
      $name = $match.Groups[1].Value
      $envValue = [Environment]::GetEnvironmentVariable($name)
      if ([string]::IsNullOrWhiteSpace($envValue)) { return $match.Value }
      return $envValue
    })
}

function Resolve-TargetRoot($Target) {
  $expanded = Expand-QaValue ([string]$Target.root)
  if ([string]::IsNullOrWhiteSpace($expanded) -or $expanded -match '\$\{') { return $null }
  if ([System.IO.Path]::IsPathRooted($expanded)) { return [System.IO.Path]::GetFullPath($expanded) }
  return [System.IO.Path]::GetFullPath((Join-Path $appDir $expanded))
}

function Get-TargetPort($Target) {
  if ($Target.serve -and $Target.serve.port) { return [int]$Target.serve.port }
  $baseUrl = Expand-QaValue ([string]$Target.baseUrl)
  if ([string]::IsNullOrWhiteSpace($baseUrl) -or $baseUrl -match '\$\{') { return $null }
  try {
    $uri = [System.Uri]$baseUrl
    if ($uri.IsAbsoluteUri -and $uri.Port -gt 0) { return [int]$uri.Port }
  } catch { }
  return $null
}

function Get-TargetHealthUrl($Target) {
  $baseUrl = Expand-QaValue ([string]$Target.baseUrl)
  if ([string]::IsNullOrWhiteSpace($baseUrl)) { return $null }
  $healthPath = [string]$Target.healthPath
  if ([string]::IsNullOrWhiteSpace($healthPath)) { $healthPath = "/" }
  if (-not $healthPath.StartsWith("/")) { $healthPath = "/" + $healthPath }
  return ($baseUrl.TrimEnd("/") + $healthPath)
}

function Get-Catalog([string]$CatalogBase = $appDir) {
  $catalogPath = Join-Path $CatalogBase "qa\projects.json"
  if (-not (Test-Path $catalogPath)) {
    Write-Host "ROJO: el checkout no trae qa/projects.json ($catalogPath)." -ForegroundColor Red
    Write-Host "La revisión servida es $(Get-AppSha): si esperabas otra, el fetch falló y el checkout quedó atrasado."
    exit 1
  }
  # -Encoding UTF8 explícito: el catálogo es JSON sin BOM, y Windows PowerShell
  # 5.1 lo leería como ANSI y convertiría "QA · x" en "QA Â· x".
  $catalog = Get-Content $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json

  # El catálogo local solo pisa targets ya declarados en el versionado: nunca
  # inventa slugs nuevos. Se conserva el orden del catálogo versionado.
  if (Test-Path $localCatalogPath) {
    try {
      $local = Get-Content $localCatalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
      $targets = @($catalog.targets)
      $bySlug = @{}
      foreach ($target in $targets) { $bySlug[[string]$target.slug] = $true }
      foreach ($localTarget in @($local.targets)) {
        if (-not $localTarget) { continue }
        $slug = [string]$localTarget.slug
        if (-not $slug -or -not $bySlug.ContainsKey($slug)) {
          Write-Warn "el catálogo local declara '$slug', que no existe en qa/projects.json; se ignora (no puede inventar targets)"
          continue
        }
        foreach ($target in $targets) {
          if ([string]$target.slug -eq $slug) {
            foreach ($prop in $localTarget.PSObject.Properties) {
              $target | Add-Member -NotePropertyName $prop.Name -NotePropertyValue $prop.Value -Force
            }
            break
          }
        }
      }
      $catalog.targets = $targets
    } catch {
      Write-Warn "el catálogo local no es JSON válido, se ignora: $($_.Exception.Message)"
    }
  }

  # Valida identidad y puertos únicos de los targets efectivos.
  $seenSlugs = @{}
  $seenPorts = @{}
  $validated = @()
  foreach ($target in @($catalog.targets)) {
    $slug = [string]$target.slug
    if ([string]::IsNullOrWhiteSpace($slug)) {
      Write-Host "ROJO: hay un target del catálogo sin slug." -ForegroundColor Red
      exit 1
    }
    if ($seenSlugs.ContainsKey($slug)) {
      Write-Host "ROJO: slug duplicado en el catálogo: '$slug'." -ForegroundColor Red
      exit 1
    }
    $seenSlugs[$slug] = $true
    $port = Get-TargetPort $target
    if ($null -ne $port) {
      if ($seenPorts.ContainsKey([string]$port)) {
        Write-Host "ROJO: puerto duplicado :$port en '$slug' y '$($seenPorts[[string]$port])'." -ForegroundColor Red
        exit 1
      }
      $seenPorts[[string]$port] = $slug
    }
    $validated += $target
  }
  $catalog.targets = $validated
  return $catalog
}

function Get-AppSha {
  if (-not (Test-Path (Join-Path $appDir ".git"))) { return "sin-checkout" }
  return (& git -C $appDir rev-parse --short HEAD 2>$null | Select-Object -First 1)
}

# --- Preparación de targets mutables ----------------------------------------
function Remove-QaTree([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
      Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
      return
    } catch {
      if ($attempt -eq 5) { throw }
      Start-Sleep -Milliseconds 300
      try {
        Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
          try { $_.Attributes = [System.IO.FileAttributes]::Normal } catch { }
        }
      } catch { }
    }
  }
}

function Initialize-QaMutableTarget($Target, [string]$EnvRoot, [string]$CheckoutDir) {
  $setup = $Target.setup
  $slug = [string]$Target.slug
  $name = [string]$Target.name
  $resolvedRoot = Resolve-TargetRoot $Target
  if (-not $resolvedRoot) {
    Write-Host "ROJO: el target mutable '$name' tiene root sin resolver." -ForegroundColor Red
    exit 1
  }
  $targetRoot = [System.IO.Path]::GetFullPath($resolvedRoot)
  $prefix = [System.IO.Path]::GetFullPath((Join-Path $EnvRoot "targets")).TrimEnd('\') + '\'
  if (-not $targetRoot.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Host "ROJO: el target mutable '$slug' debe vivir dentro de $prefix (root resuelto: $targetRoot)." -ForegroundColor Red
    exit 1
  }
  $from = [string]$setup.from
  if ([string]::IsNullOrWhiteSpace($from) -or [System.IO.Path]::IsPathRooted($from)) {
    Write-Host "ROJO: el setup de '$slug' necesita un `from` relativo al checkout." -ForegroundColor Red
    exit 1
  }
  $appPrefix = [System.IO.Path]::GetFullPath($CheckoutDir).TrimEnd('\') + '\'
  $sourcePath = [System.IO.Path]::GetFullPath((Join-Path $CheckoutDir $from))
  if (-not $sourcePath.StartsWith($appPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Host "ROJO: el fixture '$from' de '$slug' apunta fuera del checkout." -ForegroundColor Red
    exit 1
  }
  if (-not (Test-Path -LiteralPath $sourcePath -PathType Container)) {
    Write-Host "ROJO: no existe el fixture '$from' para '$slug' ($sourcePath)." -ForegroundColor Red
    exit 1
  }

  Remove-QaTree $targetRoot
  New-Item -ItemType Directory -Force -Path $targetRoot | Out-Null
  foreach ($item in @(Get-ChildItem -LiteralPath $sourcePath -Force)) {
    Copy-Item -LiteralPath $item.FullName -Destination $targetRoot -Recurse -Force
  }

  if ($null -ne $setup.tsconfig) {
    $json = $setup.tsconfig | ConvertTo-Json -Depth 20
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText((Join-Path $targetRoot "tsconfig.json"), $json + "`n", $utf8NoBom)
  }

  if ($setup.copyTypescript) {
    $typescriptSource = Join-Path $CheckoutDir "node_modules\typescript"
    if (-not (Test-Path -LiteralPath $typescriptSource -PathType Container)) {
      Write-Host "ROJO: no hay TypeScript en $typescriptSource para copiar al target '$slug'." -ForegroundColor Red
      exit 1
    }
    $nodeModules = Join-Path $targetRoot "node_modules"
    New-Item -ItemType Directory -Force -Path $nodeModules | Out-Null
    Copy-Item -LiteralPath $typescriptSource -Destination (Join-Path $nodeModules "typescript") -Recurse -Force
  }

  if ($setup.gitInit) {
    & git -C $targetRoot config core.autocrlf false 2>&1 | Out-Null
    & git -C $targetRoot init --quiet 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "ROJO: git init falló en el target mutable '$slug' ($targetRoot)." -ForegroundColor Red
      exit 1
    }
    & git -C $targetRoot add -A 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "ROJO: git add falló en el target mutable '$slug'." -ForegroundColor Red
      exit 1
    }
    & git -C $targetRoot -c user.name="Telar Test" -c user.email="telar-test@localhost" commit --quiet -m "fixture baseline ($slug)" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "ROJO: git commit base falló en el target mutable '$slug'." -ForegroundColor Red
      exit 1
    }
  }

  Write-Dim "target mutable '$name' recreado en $targetRoot (desde $from)"
}

# --- Estado / status / stop --------------------------------------------------
$state = Get-QaState $statePath

if ($Stop) {
  $stopPorts = @()
  if ($state -and $state.PSObject.Properties.Name -contains "ports") { $stopPorts = @($state.ports) }
  Stop-QaEnv $state $statePath $stopPorts
  return
}

if ($Status) {
  Write-Step "Entorno de test · $Root"
  Write-Host ("App        :{0}  -> {1}" -f $appPort, (Get-QaPortOwner $appPort))
  Write-Host ("Postgres   :{0}  -> {1}" -f $dbPort, (Get-QaPortOwner $dbPort))
  $statusBase = if (Test-Path (Join-Path $appDir "qa\projects.json")) { $appDir } else { $repoRoot }
  $statusCatalog = Get-Catalog $statusBase
  foreach ($target in @($statusCatalog.targets)) {
    $port = Get-TargetPort $target
    $url = Expand-QaValue ([string]$target.baseUrl)
    if ($null -ne $port) {
      Write-Host ("Target     :{0}  {1}  {2}  -> {3}" -f $port, $target.slug, $url, (Get-QaPortOwner $port))
    } else {
      Write-Host ("Target     :     {0}  {1}" -f $target.slug, $url)
    }
  }
  Write-Host ("Revisión   : {0}" -f (Get-AppSha))
  Write-Host ("PIDs guardados: {0}" -f (@($state.pids) -join ", "))
  Write-Host ("Estado: {0}" -f $(if (Test-Path $statePath) { "sí ($statePath)" } else { "no" }))
  Write-Host ("URL: http://127.0.0.1:{0}" -f $appPort)
  return
}

# --- Puertos ----------------------------------------------------------------
# Una corrida anterior del propio script deja la app arriba: se baja y se
# vuelve a levantar, para que "correr dos veces" deje exactamente lo mismo.
$restartedOwn = $false
if (Test-Path $statePath) {
  Write-Dim "había un entorno de test de este script arriba; se reinicia"
  $restartedOwn = $true
  # El hash del lockfile sobrevive al reinicio: sin esto, cada corrida volvería
  # a instalar dependencias aunque nada cambió.
  $previousLockHash = $state.lockHash
  $oldPorts = @()
  if ($state -and $state.PSObject.Properties.Name -contains "ports") { $oldPorts = @($state.ports) }
  Stop-QaEnv $state $statePath $oldPorts
  $state = Get-QaState $statePath
  if ($previousLockHash) {
    $state | Add-Member -NotePropertyName lockHash -NotePropertyValue $previousLockHash -Force
  }
  # El puerto se libera cuando el proceso muere, no antes: sin esta espera el
  # chequeo de abajo fallaría contra nuestro propio reinicio.
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline -and ((Test-QaPort $appPort) -or (Test-QaPort $dbPort))) {
    Start-Sleep -Milliseconds 300
  }
}

New-Item -ItemType Directory -Force -Path $Root, $logsDir | Out-Null

# --- Checkout ----------------------------------------------------------------
# El clon sigue al remoto del repo, no a la carpeta desde donde corrés el
# script: si corrés desde un worktree efímero, clonar desde ahí deja el entorno
# apuntando a una ruta que desaparece y sin forma de actualizarse.
$sourceUrl = (& git -C $repoRoot remote get-url origin 2>$null | Select-Object -First 1)
if (-not $sourceUrl) { $sourceUrl = $repoRoot }

Write-Step "Actualizando el checkout de test..."
if (-not (Test-Path (Join-Path $appDir ".git"))) {
  & git clone --quiet $sourceUrl $appDir 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "ROJO: no se pudo clonar $sourceUrl en $appDir." -ForegroundColor Red
    exit 1
  }
  Write-Dim "clonado desde $sourceUrl"
} else {
  # Un clon viejo puede apuntar a un worktree que ya no existe: se reapunta.
  $currentUrl = (& git -C $appDir remote get-url origin 2>$null | Select-Object -First 1)
  if ($currentUrl -and $currentUrl -ne $sourceUrl) {
    & git -C $appDir remote set-url origin $sourceUrl 2>&1 | Out-Null
    Write-Dim "remoto del checkout reapuntado a $sourceUrl"
  }
  & git -C $appDir fetch --prune --quiet origin 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Warn "git fetch falló: el checkout puede estar atrasado (revisión $(Get-AppSha))"
  }
}

$dirty = (& git -C $appDir status --porcelain 2>$null | Out-String).Trim()
if ($dirty -and -not $Force) {
  Write-Host "ROJO: el checkout de test tiene cambios sin commitear:" -ForegroundColor Red
  Write-Host $dirty
  Write-Host "Cerrá esos cambios, o corré con -Force para descartarlos."
  exit 1
}
if ($dirty -and $Force) {
  & git -C $appDir checkout -- . 2>&1 | Out-Null
  $stillDirty = (& git -C $appDir status --porcelain 2>$null | Out-String).Trim()
  if ($stillDirty) {
    # `git clean -fd` está prohibido sin backup y OK humano: los no rastreados
    # quedan y se avisan, no se borran por las dudas.
    Write-Warn "quedaron cambios no rastreados en el checkout de test (no se borran solos):"
    Write-Host $stillDirty
  }
}

# origin/<ref> si existe (rama publicada); si no, el ref tal cual (sha local).
& git -C $appDir rev-parse --verify --quiet "origin/$Ref" 2>&1 | Out-Null
$target = if ($LASTEXITCODE -eq 0) { "origin/$Ref" } else { $Ref }
& git -C $appDir checkout --quiet --detach $target 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Host "ROJO: no existe la revisión '$Ref' en el checkout de test." -ForegroundColor Red
  exit 1
}
$sha = Get-AppSha
Write-Dim "revisión $Ref -> $sha"

# --- .env.local del entorno de test -----------------------------------------
# Va antes del build: `next build` importa el módulo de la base y falla sin
# DATABASE_URL. Sin GROQ_API_KEY a propósito: el motor local repara sin clave, y
# una clave pegada acá quedaría en un checkout que no es el de desarrollo.
$envPath = Join-Path $appDir ".env.local"
if (-not (Test-Path $envPath)) {
  $lines = @(
    "# Generado por scripts/qa-test.ps1: entorno de TEST.",
    "DATABASE_URL=$dbUrl",
    "GROQ_API_KEY=",
    "QA_BROWSER_PATH="
  )
  Set-Content -Path $envPath -Value $lines -Encoding utf8
  Write-Dim "creado .env.local del test (sin GROQ_API_KEY: motor local)"
} else {
  Write-Dim ".env.local del test ya existe, se respeta"
}

# El catálogo se lee acá, antes de levantar nada: si la revisión no lo trae,
# el deploy tiene que fallar sin dejar la app y el Postgres huérfanos en sus
# puertos (pasó el 2026-12-11 tras un fetch fallido).
$catalog = Get-Catalog $appDir
$base = "http://127.0.0.1:$appPort"
$targetPorts = @()
foreach ($target in @($catalog.targets)) {
  $port = Get-TargetPort $target
  if ($null -ne $port) { $targetPorts += [int]$port }
}
if ($targetPorts -contains $appPort -or $targetPorts -contains $dbPort) {
  Write-Host "ROJO: el catálogo reserva :$appPort o :$dbPort para un target." -ForegroundColor Red
  exit 1
}
$fixedPorts = @([int]$appPort, [int]$dbPort) + @($targetPorts | Select-Object -Unique)

if ($restartedOwn) {
  # En la primera corrida con un estado viejo (sin `ports`) los targets pueden
  # tardar unos ms en liberar el puerto tras el árbol de procesos.
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $busy = @($fixedPorts | Where-Object { Test-QaPort ([int]$_) })
    if ($busy.Count -eq 0) { break }
    Start-Sleep -Milliseconds 300
  }
}

if (-not (Assert-QaPortsFree $fixedPorts)) {
  # El reinicio ya bajó lo propio: si el puerto es de otro proceso, el entorno
  # queda abajo y el mensaje tiene que decirlo.
  if ($restartedOwn) { Write-Host "El entorno de test que estaba arriba quedó abajo." -ForegroundColor Yellow }
  exit 1
}

# --- Dependencias y build ----------------------------------------------------
$lockPath = Join-Path $appDir "package-lock.json"
$lockHash = if (Test-Path $lockPath) { (Get-FileHash $lockPath -Algorithm SHA256).Hash } else { "" }
$nodeModules = Join-Path $appDir "node_modules"
if (-not (Test-Path $nodeModules) -or $state.lockHash -ne $lockHash) {
  Write-Step "Instalando dependencias (npm ci)..."
  Push-Location $appDir
  try {
    & npm ci --include=dev --no-audit --no-fund 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Host "ROJO: npm ci falló en el checkout de test." -ForegroundColor Red
      exit 1
    }
  } finally { Pop-Location }
} else {
  Write-Dim "dependencias al día"
}

Write-Step "Compilando (next build)..."
Push-Location $appDir
try {
  & npm run build 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "ROJO: next build falló. Corré `npm run build` en $appDir para ver el error." -ForegroundColor Red
    exit 1
  }
} finally { Pop-Location }

# --- Targets mutables --------------------------------------------------------
$mutableTargets = @($catalog.targets | Where-Object { $_.setup })
if ($mutableTargets.Count -gt 0) {
  Write-Step "Preparando targets mutables (reset desde fixtures)..."
  foreach ($target in $mutableTargets) {
    Initialize-QaMutableTarget $target $Root $appDir
  }
}

# --- Procesos ----------------------------------------------------------------
$pids = @()
function Start-QaProcess([string]$Program, [string[]]$Arguments, [string]$WorkDir, [string]$Label) {
  $out = Join-Path $logsDir "$Label.out.log"
  $err = Join-Path $logsDir "$Label.err.log"
  $process = Start-Process -FilePath $Program -ArgumentList $Arguments -WorkingDirectory $WorkDir `
    -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
  $script:pids += $process.Id
  Write-Dim "$Label (PID $($process.Id)) -> $out"
  return $process
}

function Stop-QaPartial {
  Stop-QaEnv ([pscustomobject]@{ pids = $pids; ports = $fixedPorts }) $statePath
}

Write-Step "Levantando Postgres de test (:$dbPort, $dbName)..."
$env:PGD_PORT = "$dbPort"
$env:PGD_DATABASE = $dbName
Start-QaProcess "node" @("scripts/dev-db.mjs") $appDir "db" | Out-Null
if (-not (Wait-QaPort $dbPort 45)) {
  Write-Host "ROJO: el Postgres de test no respondió en :$dbPort (ver $logsDir\db.err.log)." -ForegroundColor Red
  Stop-QaPartial
  exit 1
}

Write-Step "Creando el esquema en $dbName..."
Push-Location $appDir
try {
  & npx drizzle-kit push --dialect postgresql --schema ./src/db/schema.ts --url $dbUrl --force 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "ROJO: drizzle-kit push falló contra $dbUrl." -ForegroundColor Red
    Stop-QaPartial
    exit 1
  }
} finally { Pop-Location }

Write-Step "Levantando la app en :$appPort..."
Start-QaProcess "node" @("node_modules/next/dist/bin/next", "start", "-p", "$appPort") $appDir "app" | Out-Null
if (-not (Wait-QaHealth "http://127.0.0.1:$appPort/api/health" 60)) {
  Write-Host "ROJO: la app no respondió en /api/health (ver $logsDir\app.err.log)." -ForegroundColor Red
  Stop-QaPartial
  exit 1
}
Write-Dim "app lista"

# --- Target servers + registro ----------------------------------------------
$registered = @()
$skipped = @()
foreach ($target in @($catalog.targets)) {
  $name = [string]$target.name
  $resolvedRoot = Resolve-TargetRoot $target
  if (-not $resolvedRoot) {
    Write-Warn "'$name' usa una variable sin definir (probá definirla o sacarlo del catálogo); se saltea"
    $skipped += $name
    continue
  }
  if (-not (Test-Path -LiteralPath $resolvedRoot -PathType Container)) {
    if ($target.ephemeral) {
      Write-Warn "'$name' es efímero y su carpeta ya no existe ($resolvedRoot); corré -Prune para limpiar la fila"
      $skipped += $name
      continue
    }
    Write-Host "ROJO: falta la carpeta de '$name' ($resolvedRoot) y no es efímero." -ForegroundColor Red
    Write-Host "Un target estable ausente es config rota: se aborta antes de mapear nada."
    Stop-QaPartial
    exit 1
  }

  if ($target.serve) {
    $serveCwd = Expand-QaValue ([string]$target.serve.cwd)
    if ([string]::IsNullOrWhiteSpace($serveCwd) -or $serveCwd -match '\$\{') { $serveCwd = "." }
    $serveCwd = if ([System.IO.Path]::IsPathRooted($serveCwd)) { $serveCwd } else {
      [System.IO.Path]::GetFullPath((Join-Path $appDir $serveCwd))
    }
    $serveArgs = @()
    $unresolved = $false
    foreach ($arg in @($target.serve.args)) {
      $expanded = Expand-QaValue ([string]$arg)
      if ($expanded -match '\$\{') { $unresolved = $true }
      $serveArgs += $expanded
    }
    if ($unresolved) {
      Write-Warn "el serve de '$name' usa una variable sin definir; no se levanta (asumí que ya está arriba)"
    } else {
      $label = "target-$(($target.slug -replace '[^a-zA-Z0-9-]', '-'))"
      Start-QaProcess ([string]$target.serve.program) $serveArgs $serveCwd $label | Out-Null
      $servePort = if ($target.serve.port) { [int]$target.serve.port } else { Get-TargetPort $target }
      if ($servePort -and -not (Wait-QaPort $servePort 30)) {
        Write-Host "ROJO: el servidor de '$name' no abrió :$servePort (ver $logsDir\$label.err.log)." -ForegroundColor Red
        Stop-QaPartial
        exit 1
      }
      $healthUrl = Get-TargetHealthUrl $target
      if ($healthUrl) {
        $healthTimeout = if ($target.healthTimeoutSec) { [int]$target.healthTimeoutSec } else { 60 }
        if (-not (Wait-QaHealth $healthUrl $healthTimeout)) {
          Write-Host "ROJO: '$name' no respondió salud en $healthUrl (ver $logsDir\$label.err.log)." -ForegroundColor Red
          Stop-QaPartial
          exit 1
        }
      }
    }
  }

  $registered += [pscustomobject]@{
    name = $name
    slug = [string]$target.slug
    root = $resolvedRoot
    baseUrl = Expand-QaValue ([string]$target.baseUrl)
    framework = [string]$target.framework
    linkTypescript = [bool]$target.linkTypescript
  }
}

# Un target TypeScript del checkout necesita el compilador para que el gate
# pueda aprobar el parche en vez de saltearse la verificación.
foreach ($entry in $registered) {
  if ($entry.linkTypescript) { Add-QaTypescriptLink $entry.name $entry.root $appDir }
}

$projects = @((Invoke-QaApi "$base/api/projects").projects)
$links = @()
foreach ($entry in $registered) {
  $match = $projects | Where-Object { $_.name -eq $entry.name } | Select-Object -First 1
  if ($match -and ($match.rootPath -ne $entry.root -or $match.baseUrl -ne $entry.baseUrl)) {
    if (-not $Force) {
      Write-Warn "'$($entry.name)' ya existe con otra ruta o URL; corré -Force para re-crearlo"
      continue
    }
    Invoke-QaApi "$base/api/projects/$($match.id)" -Method DELETE | Out-Null
    Write-Dim "'$($entry.name)' borrado para re-crearlo con la ruta del catálogo"
    $match = $null
  }

  if (-not $match) {
    $payload = @{
      name = $entry.name
      rootPath = $entry.root
      baseUrl = $entry.baseUrl
      framework = $entry.framework
    }
    $created = Invoke-QaApi "$base/api/projects" -Method POST -Payload $payload -TimeoutSec 600
    $projectId = [int]$created.project.id
    Write-Dim "proyecto '$($entry.name)' creado (id $projectId)"
  } else {
    $projectId = [int]$match.id
    Write-Dim "proyecto '$($entry.name)' ya existe (id $projectId)"
  }
  $links += @{ name = $entry.name; id = $projectId; baseUrl = $entry.baseUrl }
}

if (-not $NoMap) {
  foreach ($link in $links) {
    Write-Dim "mapeando $($link.name)..."
    try {
      Invoke-QaApi "$base/api/projects/$($link.id)/map" -Method POST -Payload @{} -TimeoutSec 900 | Out-Null
    } catch {
      Write-Warn "el mapeo de $($link.name) falló: $($_.Exception.Message)"
    }
  }
}

if ($Prune) {
  Write-Step "Podando proyectos cuya carpeta ya no existe..."
  $projects = @((Invoke-QaApi "$base/api/projects").projects)
  foreach ($project in $projects) {
    $projectRoot = [string]$project.rootPath
    # `~` no lo resuelve la app (path.resolve de Node no expande home), así que
    # una ruta con ~ cuenta como inexistente: es la fila zombie que hay que sacar.
    $exists = $false
    if ($projectRoot -and $projectRoot -notmatch '^\s*~') {
      try { $exists = Test-Path -LiteralPath $projectRoot -PathType Container } catch { $exists = $false }
    }
    if ($exists) { continue }
    Invoke-QaApi "$base/api/projects/$($project.id)" -Method DELETE | Out-Null
    Write-Dim "borrado '$($project.name)' (id $($project.id)) -> $projectRoot"
  }
}

# --- Resumen -----------------------------------------------------------------
$state = [pscustomobject]@{
  pids = $pids
  projects = @{}
  sha = $sha
  lockHash = $lockHash
  root = $Root
  ports = @($fixedPorts)
}
Save-QaState $state $statePath

Write-Host ""
Write-Host "Entorno de TEST listo · sirviendo $Ref@$sha" -ForegroundColor Green
Write-Host "  URL fija: http://127.0.0.1:$appPort"
Write-Host "  Base    : $dbUrl"
Write-Host "  Revisión: $sha  ($appDir)"
foreach ($link in $links) {
  Write-Host ("  {0,-28} http://127.0.0.1:{1}/?project={2}  ·  {3}" -f $link.name, $appPort, $link.id, $link.baseUrl)
}
if ($skipped.Count -gt 0) {
  Write-Host ("  salteados: {0}" -f ($skipped -join ", ")) -ForegroundColor DarkYellow
}
Write-Host ""
Write-Host "  Para el reparador con Groq, pegá GROQ_API_KEY en $envPath" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Para bajar todo: .\scripts\qa-test.ps1 -Stop" -ForegroundColor DarkGray
