@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"

echo.
echo  ============================================
echo   Savdo — БАРҚАРОРКУНИИ БАЗА
echo  ============================================
echo  Аз Documents / Desktop / OneDrive нусха
echo  ба ҷои асосии база нусха мешавад.
echo  ============================================
echo.

set "DEST=%LOCALAPPDATA%\Savdo\data"
mkdir "%DEST%" 2>nul

set "SRC="
if exist "%USERPROFILE%\Documents\Savdo-Backup\savdo.sqlite" set "SRC=%USERPROFILE%\Documents\Savdo-Backup\savdo.sqlite"
if exist "%USERPROFILE%\Desktop\Savdo-DB\savdo.sqlite" set "SRC=%USERPROFILE%\Desktop\Savdo-DB\savdo.sqlite"
if exist "%OneDrive%\Savdo-Backup\savdo.sqlite" set "SRC=%OneDrive%\Savdo-Backup\savdo.sqlite"
if exist "%OneDrive%\Desktop\Savdo-DB\savdo.sqlite" set "SRC=%OneDrive%\Desktop\Savdo-DB\savdo.sqlite"
if exist "%~dp0data\savdo.sqlite" if not defined SRC set "SRC=%~dp0data\savdo.sqlite"

if not defined SRC (
  echo  Нусха ёфт нашуд.
  echo  Ҷустуҷӯ: Documents\Savdo-Backup  ё  Desktop\Savdo-DB
  echo.
  pause
  exit /b 1
)

echo  Манбаъ: %SRC%
echo  Ҷои асосӣ: %DEST%\savdo.sqlite
echo.
choice /C YN /M " Нусхаро барқарор кунам? (Y/N) "
if errorlevel 2 exit /b 0

if exist "%DEST%\savdo.sqlite" (
  copy /Y "%DEST%\savdo.sqlite" "%DEST%\savdo-before-manual-restore.sqlite" >nul
)

copy /Y "%SRC%" "%DEST%\savdo.sqlite" >nul
if errorlevel 1 (
  echo  Хато ҳангоми нусха.
  pause
  exit /b 1
)

echo.
echo  OK — база барқарор шуд.
echo  Ҳозир START.bat-ро кушоед.
echo.
pause
