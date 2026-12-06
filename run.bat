@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "APP_DIR=%ROOT_DIR%\android-app"
set "PACKAGE=com.shrey.nirmasmartattendance"
set "MAIN_ACTIVITY=com.shrey.nirmasmartattendance/.MainActivity"
set "DEBUG_APK=%APP_DIR%\app\build\outputs\apk\debug\app-debug.apk"
set "RELEASE_APK=%APP_DIR%\app\build\outputs\apk\release\app-release.apk"

set "ADB_EXE="
set "SDK_ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if exist "%SDK_ADB%" set "ADB_EXE=%SDK_ADB%"
if not defined ADB_EXE (
    for /f "delims=" %%I in ('where adb 2^>nul') do if not defined ADB_EXE set "ADB_EXE=%%I"
)
if defined ADB_EXE (
    for %%I in ("%ADB_EXE%") do set "PATH=%%~dpI;%PATH%"
)

if not defined JAVA_HOME if exist "C:\src\java_jdk_17_0_14" set "JAVA_HOME=C:\src\java_jdk_17_0_14"
if not defined ANDROID_HOME if exist "%LOCALAPPDATA%\Android\Sdk" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"

if not exist "%APP_DIR%\gradlew.bat" (
    echo [ERROR] Android project not found at: %APP_DIR%
    exit /b 1
)

set "ARG_TARGET="
set "MODE="

:parse_args
if "%~1"=="" goto :args_done
set "A=%~1"
if /I "%A%"=="debug"        ( set "MODE=1" & shift & goto :parse_args )
if /I "%A%"=="log"          ( set "MODE=2" & shift & goto :parse_args )
if /I "%A%"=="logs"         ( set "MODE=2" & shift & goto :parse_args )
if /I "%A%"=="release"      ( set "MODE=3" & shift & goto :parse_args )
if /I "%A%"=="release-only" ( set "MODE=4" & shift & goto :parse_args )
if /I "%A%"=="debug-only"   ( set "MODE=5" & shift & goto :parse_args )
if /I "%A%"=="sync"         ( set "MODE=6" & shift & goto :parse_args )
if /I "%A%"=="add sub"      ( set "MODE=7" & shift & goto :parse_args )
if /I "%A%"=="add_sub"      ( set "MODE=7" & shift & goto :parse_args )
if /I "%A%"=="add-sub"      ( set "MODE=7" & shift & goto :parse_args )
if "%A%"=="1" ( set "MODE=1" & shift & goto :parse_args )
if "%A%"=="2" ( set "MODE=2" & shift & goto :parse_args )
if "%A%"=="3" ( set "MODE=3" & shift & goto :parse_args )
if "%A%"=="4" ( set "MODE=4" & shift & goto :parse_args )
if "%A%"=="5" ( set "MODE=5" & shift & goto :parse_args )
if "%A%"=="6" ( set "MODE=6" & shift & goto :parse_args )
if "%A%"=="7" ( set "MODE=7" & shift & goto :parse_args )
set "ARG_TARGET=%A%"
shift
goto :parse_args
:args_done

if defined MODE goto :run_mode

echo.
echo ===============================================================
echo   Nirma_Smart_Attendance - Android Build ^& ADB Runner
echo ===============================================================
echo   [1] Debug APK    - Sync ext, build debug, install ^& launch
echo   [2] App Logs     - Stream live logcat for running app
echo   [3] Release APK  - Sync ext, build minified APK, install ^& launch
echo   [4] Build Release APK only
echo   [5] Build Debug APK only
echo   [6] Sync Extension Assets only (utils/content/dashboard/icons)
echo   [7] Add Timetable JSON (Developer GUI)
echo.
set /p "MODE=Choose action [1-7, default 1]: "
if "%MODE%"=="" set "MODE=1"

:run_mode
if "%MODE%"=="7" goto :do_add_subject
if "%MODE%"=="6" goto :do_sync_only
if "%MODE%"=="4" goto :do_release_only
if "%MODE%"=="5" goto :do_debug_only

if not defined ADB_EXE (
    echo [ERROR] adb.exe not found in %SDK_ADB% or PATH.
    exit /b 1
)
call :select_device
if errorlevel 1 exit /b 1

if "%MODE%"=="2" goto :stream_logs
if "%MODE%"=="3" goto :do_release_install
goto :do_debug_install

:do_add_subject
if not exist "%ROOT_DIR%\add_subject.py" (
    echo [ERROR] add_subject.py not found at: %ROOT_DIR%\add_subject.py
    exit /b 1
)
echo.
echo ^> Launching Timetable Publisher GUI...
python "%ROOT_DIR%\add_subject.py"
goto :eof

:do_sync_only
echo.
echo ^> Syncing Chrome extension code into Android assets...
pushd "%APP_DIR%"
call gradlew.bat :app:syncExtensionAssets --console=plain --warning-mode=none
set "RC=%errorlevel%"
popd
if %RC% neq 0 (
    echo [ERROR] Extension asset sync failed.
    exit /b %RC%
)
echo [OK] Extension code synced to app\src\main\assets\ext
goto :eof

:do_debug_only
echo.
echo ^> Syncing extension assets ^& building Debug APK...
pushd "%APP_DIR%"
call gradlew.bat :app:assembleDebug --console=plain --warning-mode=none
set "RC=%errorlevel%"
popd
if %RC% neq 0 (
    echo [ERROR] Debug build failed.
    exit /b %RC%
)
call :show_apk_info "%DEBUG_APK%"
goto :eof

:do_release_only
call :ensure_release_keystore
echo.
echo ^> Syncing extension assets ^& building minified Release APK...
pushd "%APP_DIR%"
call gradlew.bat :app:assembleRelease --console=plain --warning-mode=none
set "RC=%errorlevel%"
popd
if %RC% neq 0 (
    echo [ERROR] Release build failed.
    exit /b %RC%
)
call :show_apk_info "%RELEASE_APK%"
if not exist "%ROOT_DIR%\out" mkdir "%ROOT_DIR%\out"
copy /Y "%RELEASE_APK%" "%ROOT_DIR%\out\Nirma_Smart_Attendance.apk" >nul
if errorlevel 1 (
    echo [WARN] Failed to copy Release APK to %ROOT_DIR%\out\Nirma_Smart_Attendance.apk
) else (
    echo [OK] Exported: %ROOT_DIR%\out\Nirma_Smart_Attendance.apk
)
goto :eof

:do_debug_install
echo.
echo ^> Building Debug APK...
pushd "%APP_DIR%"
call gradlew.bat :app:assembleDebug --console=plain --warning-mode=none
set "RC=%errorlevel%"
popd
if %RC% neq 0 (
    echo [ERROR] Debug build failed.
    exit /b %RC%
)
call :show_apk_info "%DEBUG_APK%"
call :install_and_launch "%DEBUG_APK%"
goto :eof

:do_release_install
call :ensure_release_keystore
echo.
echo ^> Building minified Release APK...
pushd "%APP_DIR%"
call gradlew.bat :app:assembleRelease --console=plain --warning-mode=none
set "RC=%errorlevel%"
popd
if %RC% neq 0 (
    echo [ERROR] Release build failed.
    exit /b %RC%
)
call :show_apk_info "%RELEASE_APK%"
call :install_and_launch "%RELEASE_APK%"
goto :eof

:show_apk_info
set "TARGET_APK=%~1"
if exist "%TARGET_APK%" (
    for %%F in ("%TARGET_APK%") do (
        set /a "KB=%%~zF / 1024"
        echo [OK] APK ready: %TARGET_APK% (!KB! KB / %%~zF bytes^)
    )
)
goto :eof

:ensure_release_keystore
if exist "%APP_DIR%\key.properties" goto :eof
set "KEYSTORE_PATH=%APP_DIR%\release-key.jks"
set "KEYTOOL_EXE=keytool"
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\keytool.exe" set "KEYTOOL_EXE=%JAVA_HOME%\bin\keytool.exe"
if not exist "%KEYSTORE_PATH%" (
    echo ^> Generating release signing keystore at %KEYSTORE_PATH%...
    "%KEYTOOL_EXE%" -genkeypair -v -keystore "%KEYSTORE_PATH%" -alias nsa_release -keyalg RSA -keysize 2048 -validity 10000 -storepass nsa_release_2026 -keypass nsa_release_2026 -dname "CN=Nirma_Smart_Attendance, OU=App, O=Nirma, L=Ahmedabad, S=GJ, C=IN" >nul 2>&1
    if errorlevel 1 (
        echo [WARN] keytool failed; Release APK will fall back to debug signing.
        goto :eof
    )
)
(
    echo storeFile=../release-key.jks
    echo storePassword=nsa_release_2026
    echo keyAlias=nsa_release
    echo keyPassword=nsa_release_2026
) > "%APP_DIR%\key.properties"
echo [OK] Release signing configured: %APP_DIR%\key.properties
goto :eof

:select_device
if defined ARG_TARGET (
    echo %ARG_TARGET% | findstr ":" >nul
    if not errorlevel 1 (
        echo ^> Connecting to %ARG_TARGET%...
        "%ADB_EXE%" connect "%ARG_TARGET%"
    )
    set "DEVICE=%ARG_TARGET%"
    "%ADB_EXE%" -s "!DEVICE!" get-state >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Device "!DEVICE!" is offline or unreachable.
        exit /b 1
    )
    echo [OK] Using device: !DEVICE!
    exit /b 0
)

"%ADB_EXE%" start-server >nul 2>&1
set "DEV_COUNT=0"
for /f "tokens=1,2" %%A in ('adb devices 2^>nul') do (
    if "%%B"=="device" (
        set /a "DEV_COUNT+=1"
        set "DEV_!DEV_COUNT!=%%A"
    )
)

if !DEV_COUNT! EQU 0 (
    echo.
    echo [ERROR] No online ADB devices found. Connect a phone with USB/Wireless debugging enabled.
    "%ADB_EXE%" devices -l
    exit /b 1
)

if !DEV_COUNT! EQU 1 (
    set "DEVICE=!DEV_1!"
    echo [OK] Auto-selected device: !DEVICE!
    exit /b 0
)

echo.
echo Multiple ADB devices connected:
for /L %%I in (1,1,!DEV_COUNT!) do (
    echo   [%%I] !DEV_%%I!
)
set /p "PICK=Select device number [1-!DEV_COUNT!]: "
set "DEVICE=!DEV_%PICK%!"
if not defined DEVICE (
    echo [ERROR] Invalid device selection.
    exit /b 1
)
echo [OK] Using device: !DEVICE!
exit /b 0

:install_and_launch
set "APK_FILE=%~1"
if not exist "%APK_FILE%" (
    echo [ERROR] APK missing: %APK_FILE%
    exit /b 1
)

set "CUR_USER=0"
for /f "delims=" %%U in ('adb -s "%DEVICE%" shell am get-current-user 2^>nul') do set "CUR_USER=%%U"
set "CUR_USER=%CUR_USER: =%"
if not defined CUR_USER set "CUR_USER=0"

echo ^> Pushing APK to %DEVICE% (Android user !CUR_USER!)...
adb -s "%DEVICE%" push "%APK_FILE%" /data/local/tmp/nsa_app.apk >nul
if errorlevel 1 (
    echo [ERROR] Failed to push APK to device.
    exit /b 1
)

set "INST_OUT="
for /f "delims=" %%O in ('adb -s "%DEVICE%" shell pm install --user !CUR_USER! -g -r -d /data/local/tmp/nsa_app.apk 2^>^&1') do (
    set "INST_OUT=!INST_OUT! %%O"
    echo   %%O
)

echo !INST_OUT! | findstr /I "Success" >nul
if errorlevel 1 (
    echo !INST_OUT! | findstr /I "INSTALL_FAILED_UPDATE_INCOMPATIBLE INSTALL_FAILED_VERSION_DOWNGRADE" >nul
    if not errorlevel 1 (
        echo ^> Replacing incompatible previous signature for %PACKAGE%...
        "%ADB_EXE%" -s "%DEVICE%" shell pm uninstall --user !CUR_USER! %PACKAGE% >nul 2>&1
        "%ADB_EXE%" -s "%DEVICE%" shell pm install --user !CUR_USER! -g /data/local/tmp/nsa_app.apk
    ) else (
        echo [WARN] Direct pm install reported an issue; trying adb install -r -d...
        "%ADB_EXE%" -s "%DEVICE%" install -r -d "%APK_FILE%"
    )
)

"%ADB_EXE%" -s "%DEVICE%" shell rm -f /data/local/tmp/nsa_app.apk >nul 2>&1

echo ^> Launching %MAIN_ACTIVITY%...
"%ADB_EXE%" -s "%DEVICE%" shell am start --user !CUR_USER! -n %MAIN_ACTIVITY%
if errorlevel 1 (
    echo [ERROR] Launch failed.
    exit /b 1
)
echo [OK] Installed and launched on %DEVICE%!
goto :eof

:stream_logs
call :resolve_pid
if not defined APP_PID (
    echo ^> App not running yet; launching %MAIN_ACTIVITY%...
    adb -s "%DEVICE%" shell am start -n %MAIN_ACTIVITY% >nul
    timeout /t 2 /nobreak >nul
    call :resolve_pid
)
if not defined APP_PID (
    echo [ERROR] Could not resolve PID for %PACKAGE%.
    exit /b 1
)
echo ^> Streaming logcat for %PACKAGE% (PID !APP_PID!) - Ctrl+C to stop
adb -s "%DEVICE%" logcat --pid=!APP_PID! -v time
goto :eof

:resolve_pid
set "APP_PID="
for /f "tokens=1" %%P in ('adb -s "%DEVICE%" shell pidof -s %PACKAGE% 2^>nul') do (
    if not defined APP_PID set "APP_PID=%%P"
)
if not defined APP_PID (
    for /f "tokens=2" %%P in ('adb -s "%DEVICE%" shell ps -A 2^>nul ^| findstr /E "%PACKAGE%"') do (
        if not defined APP_PID set "APP_PID=%%P"
    )
)
if defined APP_PID set "APP_PID=%APP_PID: =%"
goto :eof
