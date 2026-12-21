# One-shot launcher: starts the web API + Expo dev server (if not already running),
# wires adb reverse, and opens A-Zee on the Galaxy A03s. Safe to re-run.
$ErrorActionPreference = 'Stop'
$Serial  = 'R9TT703HH0Y'            # Galaxy A03s (other phones may be plugged in, so always -s)
$WebPort = 3101                      # PC port (Windows reserves 2988-3087, so 3001 fails with EACCES)
$Root    = Split-Path -Parent $PSScriptRoot
$Mobile  = Join-Path (Split-Path -Parent $Root) 'MobileApp'

function Test-Port($p) { [bool](Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue) }

$state = (& adb -s $Serial get-state 2>$null)
if ($state -ne 'device') { Write-Host "Galaxy $Serial not connected via USB (state: '$state'). Plug in and allow debugging."; exit 1 }

if (-not (Test-Port $WebPort)) {
  Write-Host "Starting Next dev server on $WebPort..."
  Start-Process -WindowStyle Minimized -WorkingDirectory $Root cmd.exe -ArgumentList "/c npm run dev -- --hostname 127.0.0.1 --port $WebPort"
}
if (-not (Test-Port 8081)) {
  Write-Host "Starting Expo dev client server on 8081..."
  $env:EXPO_PUBLIC_API_URL = 'http://localhost:3001'
  Start-Process -WindowStyle Minimized -WorkingDirectory $Mobile cmd.exe -ArgumentList '/c npx expo start --dev-client --port 8081'
}

Write-Host 'Waiting for Expo on 8081...'
for ($i = 0; $i -lt 90 -and -not (Test-Port 8081); $i++) { Start-Sleep 1 }
if (-not (Test-Port 8081)) { Write-Host 'Expo did not start in time.'; exit 1 }

& adb -s $Serial reverse tcp:8081 tcp:8081 | Out-Null
& adb -s $Serial reverse tcp:3001 tcp:$WebPort | Out-Null

$url = 'azee://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081'
& adb -s $Serial shell am start -a android.intent.action.VIEW -d "'$url'" com.azee.app | Out-Null
Write-Host 'A-Zee launched on Galaxy. First web load can take ~2 minutes while Next compiles.'
