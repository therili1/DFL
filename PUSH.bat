@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "REMOTE_URL=https://github.com/therili1/DFLOM.git"

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Git не знайдено в PATH. Встанови Git для Windows: https://git-scm.com/download/win
    pause
    exit /b 1
)

if not exist ".git" (
    echo [1/6] Git ще не підключений тут -- ініціалізую...
    git init
    if errorlevel 1 goto :fail
) else (
    echo [1/6] Git вже підключений, пропускаю init.
)

REM -- .gitignore, щоб випадково не закомітити важке/згенероване
if not exist ".gitignore" (
    echo [2/6] Створюю .gitignore...
    (
        echo node_modules/
        echo dist/
        echo src-tauri/target/
        echo *.log
    ) > .gitignore
) else (
    echo [2/6] .gitignore вже є, пропускаю.
)

git remote get-url origin >nul 2>nul
if errorlevel 1 (
    echo [3/6] Підключаю віддалений репозиторій: %REMOTE_URL%
    git remote add origin "%REMOTE_URL%"
    if errorlevel 1 goto :fail
) else (
    echo [3/6] Віддалений репозиторій вже підключено, пропускаю.
)

REM -- перше ім'я гілки, з яким Git буде працювати надалі
git rev-parse --abbrev-ref HEAD >nul 2>nul
if errorlevel 1 (
    git checkout -b main
)

echo [4/6] Додаю всі зміни...
git add -A

git diff --cached --quiet
if not errorlevel 1 (
    echo Немає жодних змін для коміту -- пропускаю коміт і пуш.
    goto :done
)

set "COMMIT_MSG="
set /p COMMIT_MSG=Повідомлення коміту (Enter = автоматичне з датою/часом): 
if "%COMMIT_MSG%"=="" (
    for /f "tokens=1-3 delims=/ " %%a in ("%date%") do set "D=%%a-%%b-%%c"
    set "COMMIT_MSG=Update %D% %time%"
)

echo [5/6] Коміт: !COMMIT_MSG!
git commit -m "!COMMIT_MSG!"
if errorlevel 1 goto :fail

echo [6/6] Пушу на GitHub...
git push -u origin HEAD
if errorlevel 1 (
    echo.
    echo [ERROR] Пуш не вдався. Найчастіші причини:
    echo   - Це перший пуш і треба авторизуватись у Git (з'явиться вікно логіну GitHub)
    echo   - На GitHub вже є коміти, яких нема тут ^(спробуй: git pull --rebase origin main^)
    pause
    exit /b 1
)

:done
echo.
echo Готово.
pause
exit /b 0

:fail
echo.
echo [ERROR] Щось пішло не так на кроці вище. Дивись повідомлення Git над цим рядком.
pause
exit /b 1