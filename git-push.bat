@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "REMOTE_URL=https://github.com/therili1/DFLOM.git"

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Git not found in PATH. Install Git for Windows: https://git-scm.com/download/win
    pause
    exit /b 1
)

if not exist ".git" (
    echo [1/6] Initializing git repo...
    git init -b main
    if errorlevel 1 goto :fail
) else (
    echo [1/6] Git already initialized, skipping.
)

if not exist ".gitignore" (
    echo [2/6] Creating .gitignore...
    (
        echo node_modules/
        echo dist/
        echo src-tauri/target/
        echo *.log
    ) > .gitignore
) else (
    echo [2/6] .gitignore already exists, skipping.
)

if not exist ".gitattributes" (
    echo * -text > .gitattributes
)

git remote get-url origin >nul 2>nul
if errorlevel 1 (
    echo [3/6] Adding remote: %REMOTE_URL%
    git remote add origin "%REMOTE_URL%"
    if errorlevel 1 goto :fail
) else (
    echo [3/6] Remote already set, skipping.
)

echo [4/6] Staging all changes...
git add -A

git diff --cached --quiet
if not errorlevel 1 (
    echo No changes to commit -- skipping commit and push.
    goto :done
)

set "COMMIT_MSG="
set /p COMMIT_MSG=Commit message (Enter = auto date/time): 
if "%COMMIT_MSG%"=="" (
    set "COMMIT_MSG=Update %date% %time%"
)

echo [5/6] Committing: %COMMIT_MSG%
git commit -m "%COMMIT_MSG%"
if errorlevel 1 goto :fail

echo [6/6] Pushing to GitHub...
git push -u origin HEAD
if errorlevel 1 (
    echo.
    echo Normal push was rejected -- GitHub has commits that aren't here locally.
    echo   [1] Force push -- COMPLETELY overwrites GitHub with this commit ^(whatever is there now is gone for good^)
    echo   [2] Cancel -- do nothing, sort it out manually
    set "FORCE_CHOICE="
    set /p FORCE_CHOICE=Pick 1 or 2: 
    if "!FORCE_CHOICE!"=="1" (
        git push -u origin HEAD --force
        if errorlevel 1 goto :fail
        goto :done
    )
    goto :fail
)

:done
echo.
echo Done.
pause
exit /b 0

:fail
echo.
echo [ERROR] Something went wrong at the step above. Check the Git message printed before this line.
pause
exit /b 1
