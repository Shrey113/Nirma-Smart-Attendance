# 🤖 Option 4: Dedicated Android Application

[← Back to Main README](../README.md)

The dedicated Android app (`android-app/`) embeds **Mozilla GeckoView** with the **Nirma Smart Attendance** extension bundled natively inside the APK.

## Features
- Built-in Nirma MIS browser with automatic extension injection.
- Encrypted local password vault with fingerprint / device-lock autofill.
- Full-screen Weekly Timetable, Subject Overview Drawer, and Intelligence Dashboard.

## Build & Install via ADB
1. Connect your Android phone (`arm64-v8a`) with USB or Wireless Debugging enabled.
2. Run `run.bat` from the repository root:
   - Choose **`[1]` Debug APK** or **`[3]` Release APK** to sync extension assets, build the APK, install, and launch on your device.
   - Or run `.\run.bat release` / `.\run.bat debug` directly from PowerShell / Command Prompt.
