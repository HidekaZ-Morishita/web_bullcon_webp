@echo off
setlocal
echo ポート 8080 で稼働中のローカル PHP サーバーを停止しています...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8080" ^| findstr "LISTENING"') do (
    taskkill /PID %%a /F > nul 2>&1
)
echo 停止しました。
timeout /t 2 > nul