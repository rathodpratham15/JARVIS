# Build SAKHA.exe and SAKHA-Setup.exe on Windows.
# Usage:  $env:SAKHA_DEFAULT_SERVER="https://api.example.com"; powershell -File desktop\build_windows.ps1
# Optional signing: set SIGNTOOL_CERT_FILE and SIGNTOOL_CERT_PASSWORD (a code-signing certificate).
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
python make_icons.py
if ($env:SAKHA_DEFAULT_SERVER) { '{"server": "' + $env:SAKHA_DEFAULT_SERVER + '"}' | Set-Content -Encoding ascii desktop_defaults.json }
python -m PyInstaller --noconfirm --distpath dist --workpath build sakha_desktop.spec
& "dist\SAKHA\SAKHA.exe" --selftest
if ($env:SIGNTOOL_CERT_FILE) {
  signtool sign /f $env:SIGNTOOL_CERT_FILE /p $env:SIGNTOOL_CERT_PASSWORD /tr http://timestamp.digicert.com /td sha256 /fd sha256 "dist\SAKHA\SAKHA.exe"
} else { Write-Host "NOTE: not signed - Windows SmartScreen will warn on first run." }
iscc installer.iss
if ($env:SIGNTOOL_CERT_FILE) {
  signtool sign /f $env:SIGNTOOL_CERT_FILE /p $env:SIGNTOOL_CERT_PASSWORD /tr http://timestamp.digicert.com /td sha256 /fd sha256 "dist\SAKHA-Setup.exe"
}
Write-Host "Built desktop\dist\SAKHA-Setup.exe"
