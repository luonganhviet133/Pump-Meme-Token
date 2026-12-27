@echo off
title Meme Radar
cd /d "%~dp0"
if not exist node_modules call npm.cmd install
powershell -NoProfile -Command "$u='http://127.0.0.1:8877'; function Song { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ($u+'/api/meta')).StatusCode -eq 200 } catch { $false } }; if (-not (Song)) { Start-Process node -ArgumentList '--no-warnings','src/start.ts' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden; foreach ($i in 1..30) { Start-Sleep 1; if (Song) { break } } }; Start-Process ($u+'/#/dieu-khien')"
