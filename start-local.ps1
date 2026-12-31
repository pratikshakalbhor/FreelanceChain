$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Write-Step($msg) { Write-Host "[start-local] $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "[start-local] WARN: $msg" -ForegroundColor Yellow }
function Fail($msg) { Write-Host "[start-local] ERROR: $msg" -ForegroundColor Red; exit 1 }

function Test-Port($port) {
  try {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
  } catch {
    return $false
  }
}

function Get-PortPid($port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return $conn.OwningProcess }
  } catch {}
  return $null
}

function Wait-HttpOk($url, $name, $tries = 15, $delaySeconds = 2) {
  for ($i = 0; $i -lt $tries; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
      if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) {
        Write-Step "${name}: OK ($url)"
        return $true
      }
    } catch {
      # retry
    }
    Start-Sleep -Seconds $delaySeconds
  }
  # Fallback: if port is listening, report as started-but-unverified to avoid false hard failure.
  try {
    $uri = [System.Uri]$url
    $port = $uri.Port
    if (Test-Port $port) {
      Write-Warn "${name}: port $port is listening but HTTP check did not confirm ($url). Service may still be starting."
      return $true
    }
  } catch {}
  Write-Warn "${name}: not ready yet ($url). Check the minimized window/log."
  return $false
}

# 1) Java 25 (required for Firebase emulators)
$javaHome = $null
if (Test-Path "D:\Java25") {
  $jdk = Get-ChildItem "D:\Java25" -Directory -Filter "jdk-25*" -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $jdk) { $jdk = Get-ChildItem "D:\Java25" -Directory -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if ($jdk) { $javaHome = $jdk.FullName }
}
if (-not $javaHome) { Fail "Java 25 not found under D:\Java25. Install/extract JDK 25 there." }
$env:JAVA_HOME = $javaHome
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
try {
  $prevEAP = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $javaVer = (& java -version 2>&1 | Select-Object -First 1)
  $ErrorActionPreference = $prevEAP
  if ($javaVer) { Write-Step "Java detected: $javaVer" } else { Write-Step "Java detected at $javaHome" }
} catch {
  $ErrorActionPreference = "Continue"
  Write-Warn "Java detected at $javaHome (version string unavailable)."
}

# 2) Validate env (existence/non-empty only; never print secrets)
if (-not (Test-Path ".env")) { Fail "Missing .env in project root." }
if (-not (Test-Path "auth-server/.env")) { Fail "Missing auth-server/.env." }
$frontendEnv = Get-Content ".env" -Raw
$backendEnv = Get-Content "auth-server/.env" -Raw
foreach ($k in @('REACT_APP_ESCROW_CONTRACT_ID','REACT_APP_AUTH_SERVER_URL','REACT_APP_FIREBASE_USE_EMULATORS','REACT_APP_FIREBASE_PROJECT_ID')) {
  if ($frontendEnv -notmatch "(?m)^$k=.+") { Fail "Missing $k in .env" }
}
foreach ($k in @('SERVER_SIGNING_SECRET','FIREBASE_PROJECT_ID','FIREBASE_AUTH_EMULATOR_HOST','STELLAR_NETWORK','ESCROW_CONTRACT_ID')) {
  if ($backendEnv -notmatch "(?m)^$k=.+") { Fail "Missing $k in auth-server/.env" }
}
if ($backendEnv -match '(?m)^SERVER_SIGNING_SECRET=\s*$') { Fail "SERVER_SIGNING_SECRET is empty in auth-server/.env" }
Write-Step "Environment config validated (values not displayed)."

# 3) Start Firebase emulators
$emuPorts = @(9099,8080,9000)
$emuListening = @($emuPorts | Where-Object { Test-Port $_ })
if ($emuListening.Count -eq $emuPorts.Count) {
  Write-Step "Firebase emulators already running (ports 9099/8080/9000 in use)."
} elseif ($emuListening.Count -gt 0) {
  Write-Warn "Some emulator ports are already in use ($($emuListening -join ',')); not starting duplicates. Verify emulators manually."
} else {
  Write-Step "Starting Firebase emulators (auth,firestore,database)..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","set JAVA_HOME=$javaHome&& set PATH=$javaHome\bin;%PATH%&& npx --yes firebase-tools emulators:start --only auth,firestore,database --project demo-freelancechain" -WorkingDirectory $root -WindowStyle Minimized
}

# 4) Start backend
if (Test-Port 8787) {
  $pid8787 = Get-PortPid 8787
  Write-Step "Auth backend already running on port 8787 (PID $pid8787)."
} else {
  Write-Step "Starting auth backend (http://localhost:8787)..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm start" -WorkingDirectory (Join-Path $root "auth-server") -WindowStyle Minimized
}

# 5) Start frontend
if (Test-Port 3000) {
  $pid3000 = Get-PortPid 3000
  Write-Step "Frontend already running on port 3000 (PID $pid3000)."
} else {
  Write-Step "Starting React frontend (http://localhost:3000)..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm start" -WorkingDirectory $root -WindowStyle Minimized
}

# 6) Readiness checks
Write-Step "Waiting for service readiness..."
$backendOk = Wait-HttpOk -url "http://localhost:8787/health" -name "Backend health" -tries 30 -delaySeconds 2
$frontendOk = Wait-HttpOk -url "http://localhost:3000" -name "Frontend" -tries 30 -delaySeconds 2

# Emulator port checks (no secrets)
foreach ($p in $emuPorts) {
  if (Test-Port $p) { Write-Step "Emulator port ${p}: LISTENING" } else { Write-Warn "Emulator port ${p}: not listening" }
}

Write-Host ""
Write-Host "FreelanceChain local services" -ForegroundColor Green
Write-Host "Frontend:            http://localhost:3000"
Write-Host "Backend:             http://localhost:8787"
Write-Host "Backend health:      http://localhost:8787/health"
Write-Host "Firebase Auth:       127.0.0.1:9099"
Write-Host "Firestore:           127.0.0.1:8080"
Write-Host "Realtime Database:   127.0.0.1:9000"
Write-Host ""
if (-not $backendOk -or -not $frontendOk) {
  Write-Warn "One or more services are not ready yet. Wait a moment and re-run this script; it is safe to re-run."
} else {
  Write-Step "All core services are ready. Re-running this script is safe (it will not start duplicates)."
}
Write-Host "Services run in separate minimized windows. Do not close them during manual testing." -ForegroundColor Yellow
