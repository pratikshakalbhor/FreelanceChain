$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Write-Step($msg) { Write-Host "[start-local] $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "[start-local] ERROR: $msg" -ForegroundColor Red; exit 1 }

# 1) Java 25
$javaHome = $null
if (Test-Path "D:\Java25") {
  $jdk = Get-ChildItem "D:\Java25" -Directory -Filter "jdk-25*" -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $jdk) { $jdk = Get-ChildItem "D:\Java25" -Directory -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if ($jdk) { $javaHome = $jdk.FullName }
}
if (-not $javaHome) { Fail "Java 25 not found under D:\Java25" }
$env:JAVA_HOME = $javaHome
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
Write-Step "Java: $(& java -version 2>&1 | Select-Object -First 1)"

# 2) Validate env
if (-not (Test-Path ".env")) { Fail "Missing .env" }
if (-not (Test-Path "auth-server/.env")) { Fail "Missing auth-server/.env" }
$frontendEnv = Get-Content ".env" -Raw
$backendEnv = Get-Content "auth-server/.env" -Raw
foreach ($k in @('REACT_APP_ESCROW_CONTRACT_ID','REACT_APP_AUTH_SERVER_URL','REACT_APP_FIREBASE_USE_EMULATORS','REACT_APP_FIREBASE_PROJECT_ID')) {
  if ($frontendEnv -notmatch "(?m)^$k=.+") { Fail "Missing $k in .env" }
}
foreach ($k in @('SERVER_SIGNING_SECRET','FIREBASE_PROJECT_ID','FIREBASE_AUTH_EMULATOR_HOST','STELLAR_NETWORK','ESCROW_CONTRACT_ID')) {
  if ($backendEnv -notmatch "(?m)^$k=.+") { Fail "Missing $k in auth-server/.env" }
}
if ($backendEnv -match '(?m)^SERVER_SIGNING_SECRET=\s*$') { Fail "SERVER_SIGNING_SECRET is empty in auth-server/.env" }
Write-Step "Environment config validated."

# 3) Avoid duplicate processes (basic port check)
function Test-Port($port) {
  try { return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1) } catch { return $false }
}

# 4) Start Firebase emulators (persistent)
if (Test-Port 9099 -or Test-Port 8080 -or Test-Port 9000) {
  Write-Step "Firebase emulator ports already in use; assuming emulators are running."
} else {
  Write-Step "Starting Firebase emulators (auth,firestore,database)..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npx --yes firebase-tools emulators:start --only auth,firestore,database --project demo-freelancechain" -WorkingDirectory $root -WindowStyle Minimized
}

# 5) Start backend
if (Test-Port 8787) {
  Write-Step "Backend port 8787 already in use; assuming backend is running."
} else {
  Write-Step "Starting auth backend..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm start" -WorkingDirectory (Join-Path $root "auth-server") -WindowStyle Minimized
}

# 6) Start frontend
if (Test-Port 3000) {
  Write-Step "Frontend port 3000 already in use; assuming frontend is running."
} else {
  Write-Step "Starting React frontend..."
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm start" -WorkingDirectory $root -WindowStyle Minimized
}

# 7) Readiness checks
Write-Step "Waiting for services..."
$healthOk = $false
for ($i=0; $i -lt 60; $i++) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:8787/health" -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $healthOk = $true; break }
  } catch {}
  Start-Sleep -Seconds 2
}
if ($healthOk) { Write-Step "Backend health: OK (http://localhost:8787/health)" } else { Write-Step "Backend health: not ready yet (check backend window/logs)" }

$frontOk = $false
for ($i=0; $i -lt 60; $i++) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:3000" -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $frontOk = $true; break }
  } catch {}
  Start-Sleep -Seconds 2
}
if ($frontOk) { Write-Step "Frontend: OK (http://localhost:3000)" } else { Write-Step "Frontend: not ready yet (check frontend window/logs)" }

Write-Host ""
Write-Host "FreelanceChain local services" -ForegroundColor Green
Write-Host "Frontend:            http://localhost:3000"
Write-Host "Backend:             http://localhost:8787"
Write-Host "Backend health:      http://localhost:8787/health"
Write-Host "Firebase Auth:       127.0.0.1:9099"
Write-Host "Firestore:           127.0.0.1:8080"
Write-Host "Realtime Database:   127.0.0.1:9000"
Write-Host ""
Write-Host "Services were started in separate windows (minimized). Keep them running for manual testing." -ForegroundColor Yellow
