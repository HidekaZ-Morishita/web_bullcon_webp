@echo off
setlocal
cd /d "%~dp0"
title Bullcon HP - Local PHP Server (0.0.0.0:8080)

set "PHP_BIN="
where php > nul 2>&1
if %ERRORLEVEL% equ 0 set "PHP_BIN=php"
if not defined PHP_BIN if exist "C:\Users\taku-\php\php.exe" set "PHP_BIN=C:\Users\taku-\php\php.exe"

if not defined PHP_BIN (
    echo [ERROR] PHP が見つかりませんでした。
    pause
    exit /b 1
)

set "LAN_IP="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)' } | Sort-Object InterfaceMetric | Select-Object -First 1 -ExpandProperty IPAddress"`) do (
    set "LAN_IP=%%i"
)
if not defined LAN_IP set "LAN_IP=localhost"

echo ========================================================
echo   Bullcon HP - ローカル PHP サーバー起動 (LAN共有対応)
echo ========================================================
echo.
echo [情報] ドキュメントルート: %CD%
echo [情報] PHP:                %PHP_BIN%
echo [情報] バインド:           0.0.0.0:8080
echo [情報] HP URL:             http://%LAN_IP%:8080/
echo [情報] 製品新着情報ページ: http://%LAN_IP%:8080/html/news/products_news.html
echo [情報] 車種適合検索ページ: http://%LAN_IP%:8080/html/match_accessory/match.html
echo.
echo [利用可能なLAN IP一覧]
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)' } | Sort-Object InterfaceMetric | ForEach-Object { '  ' + $_.InterfaceAlias + ': http://' + $_.IPAddress + ':8080/' }"`) do (
    echo %%i
)
echo.
echo 終了するには [Ctrl + C] を押すか、stop_local_server.bat を実行してください。
echo ========================================================
echo.

start "" "http://%LAN_IP%:8080/"
"%PHP_BIN%" -S 0.0.0.0:8080 -t "%CD%"

if %ERRORLEVEL% neq 0 (
    echo.
    echo [ERROR] サーバーが停止しました（ポート 8080 が使用中の可能性があります）。
    pause
)
