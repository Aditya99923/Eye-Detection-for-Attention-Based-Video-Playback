@echo off
echo Stopping Attention Proctoring servers...

powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -ne 'powershell.exe' -and $_.CommandLine -like '*uvicorn*main:app*' } | ForEach-Object { taskkill /F /T /PID $_.ProcessId | Out-Null }" >nul 2>&1

for %%P in (8000 5000 5173) do (
    for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
        if not "%%A"=="0" (
            echo Stopping service on port %%P - PID %%A...
            taskkill /F /T /PID %%A >nul 2>&1
        )
    )
)

echo.
echo All proctoring servers stopped.
timeout /t 2 /nobreak >nul