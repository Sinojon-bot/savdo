@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  Savdo -^> GitHub (Render худкор нав мешавад)
echo  ==========================================
where git >nul 2>nul || (echo Git ёфт нашуд. & pause & exit /b 1)
git add -A
git -c user.name="Sino Nazarov" -c user.email="Sinojon-bot@users.noreply.github.com" commit -m "Savdo 1.1: new design, central warehouse, director-only delete, offline mode, APK download, safe cloud backup" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01NHtb8NU4j66S1addBzNYbd"
git push origin HEAD:main
if errorlevel 1 (
  echo.
  echo  XATO: push нашуд. Ин тирезаро акс гиред ва ба Claude фиристед.
) else (
  echo.
  echo  TAYYOR: код ба GitHub рафт. Render 2-5 дакика баъд нав мешавад.
)
echo.
pause
