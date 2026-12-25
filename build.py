"""Nirma Smart Attendance - Android build, ADB runner and GitHub release upload.

Run `python build.py` for the menu, or pass an action directly:

    python build.py debug | log | release | 3r | release-only | debug-only | sync | add-sub
    python build.py release 192.168.1.5:5555     (choose a device)
"""

import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
APP_DIR = ROOT_DIR / "android-app"
GRADLE_FILE = APP_DIR / "app" / "build.gradle.kts"
DEBUG_APK = APP_DIR / "app/build/outputs/apk/debug/app-debug.apk"
RELEASE_APK = APP_DIR / "app/build/outputs/apk/release/app-release.apk"
KEYSTORE = APP_DIR / "release-key.jks"
KEY_PROPERTIES = APP_DIR / "key.properties"
# Users download this exact name from releases/latest, so it must never change.
EXPORT_APK = ROOT_DIR / "out" / "Nirma_Smart_Attendance.apk"

PACKAGE = "com.shrey.nirmasmartattendance"
MAIN_ACTIVITY = f"{PACKAGE}/.MainActivity"
DEVICE_TMP_APK = "/data/local/tmp/nsa_app.apk"

GITHUB_OWNER = "Shrey113"
GITHUB_REPO = f"{GITHUB_OWNER}/Nirma-Smart-Attendance"
TAG_PREFIX = "Nirma-Smart-Attendance-V."
# Signing certificate of the published 0.1 and 0.2 APKs. Android only updates
# an installed app when the new APK is signed with the same key.
PUBLISHED_CERT_SHA256 = "6b4cd7ea571af26f848788d8512a265fb4a8b1eec3fcf23d522207068a0d29cb"

ACTIONS = {
    "1": "1", "debug": "1",
    "2": "2", "log": "2", "logs": "2",
    "3": "3", "release": "3",
    "3r": "3r", "upload": "3r", "release-upload": "3r",
    "4": "4", "release-only": "4",
    "5": "5", "debug-only": "5",
    "6": "6", "sync": "6",
    "7": "7", "add sub": "7", "add_sub": "7", "add-sub": "7",
}

MENU = """
===============================================================
  Nirma_Smart_Attendance - Android Build & ADB Runner
===============================================================
  [1]  Debug APK    - Sync ext, build debug, install & launch
  [2]  App Logs     - Stream live logcat for running app
  [3]  Release APK  - Sync ext, build minified APK, install & launch
  [3r] Release APK  - Build and upload to the GitHub release
  [4]  Build Release APK only
  [5]  Build Debug APK only
  [6]  Sync Extension Assets only (utils/content/dashboard/icons)
  [7]  Add Timetable JSON (Developer GUI)
"""


class BuildError(Exception):
    pass


def run(cmd, **kwargs):
    return subprocess.run([str(c) for c in cmd], **kwargs)


def capture(cmd, check=False):
    """Run a command and return (exit code, stdout, stderr) as text."""
    result = run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if check and result.returncode != 0:
        raise BuildError((result.stderr or result.stdout).strip() or f"{cmd[0]} failed.")
    return result.returncode, result.stdout.strip(), result.stderr.strip()


def confirm(question):
    try:
        return input(f"{question} [y/N]: ").strip().lower() in ("y", "yes")
    except EOFError:
        return False


# ---------------------------------------------------------------- environment

def setup_environment():
    if not (APP_DIR / "gradlew.bat").exists():
        raise BuildError(f"Android project not found at: {APP_DIR}")
    jdk = Path(r"C:\src\java_jdk_17_0_14")
    if not os.environ.get("JAVA_HOME") and jdk.exists():
        os.environ["JAVA_HOME"] = str(jdk)
    sdk = Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk"
    if not os.environ.get("ANDROID_HOME") and sdk.exists():
        os.environ["ANDROID_HOME"] = str(sdk)


def find_adb():
    home = os.environ.get("ANDROID_HOME")
    if home:
        sdk_adb = Path(home) / "platform-tools" / "adb.exe"
        if sdk_adb.exists():
            return str(sdk_adb)
    adb = shutil.which("adb")
    if not adb:
        raise BuildError("adb.exe not found in the Android SDK or PATH.")
    return adb


# ---------------------------------------------------------------------- build

def gradle(task):
    result = run([APP_DIR / "gradlew.bat", f":app:{task}", "--console=plain",
                  "--warning-mode=none"], cwd=APP_DIR)
    if result.returncode != 0:
        raise BuildError(f"Gradle task {task} failed.")


def show_apk_info(apk):
    size = apk.stat().st_size
    print(f"[OK] APK ready: {apk} ({size // 1024} KB / {size} bytes)")


def build_debug():
    print("\n> Syncing extension assets & building Debug APK...")
    gradle("assembleDebug")
    show_apk_info(DEBUG_APK)
    return DEBUG_APK


def build_release():
    ensure_release_keystore()
    print("\n> Syncing extension assets & building minified Release APK...")
    gradle("assembleRelease")
    show_apk_info(RELEASE_APK)
    EXPORT_APK.parent.mkdir(exist_ok=True)
    shutil.copyfile(RELEASE_APK, EXPORT_APK)
    print(f"[OK] Exported: {EXPORT_APK}")
    return EXPORT_APK


def sync_assets():
    print("\n> Syncing Chrome extension code into Android assets...")
    gradle("syncExtensionAssets")
    print(r"[OK] Extension code synced to app\src\main\assets\ext")


def add_timetable():
    script = ROOT_DIR / "add_subject.py"
    if not script.exists():
        raise BuildError(f"add_subject.py not found at: {script}")
    print("\n> Launching Timetable Publisher GUI...")
    if run([sys.executable, script]).returncode != 0:
        raise BuildError("Timetable Publisher closed with an error.")


def ensure_release_keystore():
    if KEY_PROPERTIES.exists():
        return
    if KEYSTORE.exists():
        raise BuildError(f"{KEYSTORE} exists but {KEY_PROPERTIES} is missing. "
                         "Restore key.properties with the key's password.")
    print(f"> Generating release signing keystore at {KEYSTORE}...")
    password = secrets.token_urlsafe(24)
    java_home = os.environ.get("JAVA_HOME")
    keytool = Path(java_home) / "bin" / "keytool.exe" if java_home else "keytool"
    capture([keytool, "-genkeypair", "-keystore", KEYSTORE, "-alias", "nsa_release",
             "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
             "-storepass", password, "-keypass", password, "-dname",
             "CN=Nirma Smart Attendance, OU=App, O=Nirma, L=Ahmedabad, S=GJ, C=IN"], check=True)
    KEY_PROPERTIES.write_text(
        f"storeFile=../release-key.jks\nstorePassword={password}\n"
        f"keyAlias=nsa_release\nkeyPassword={password}\n", encoding="ascii")
    print(f"[OK] Release signing configured: {KEY_PROPERTIES}")
    print("[IMPORTANT] Back up release-key.jks and key.properties. "
          "Without them you cannot update the app.")


# --------------------------------------------------------------------- device

def select_device(adb, target):
    if target:
        if ":" in target:
            print(f"> Connecting to {target}...")
            run([adb, "connect", target])
        if capture([adb, "-s", target, "get-state"])[0] != 0:
            raise BuildError(f'Device "{target}" is offline or unreachable.')
        print(f"[OK] Using device: {target}")
        return target

    lines = capture([adb, "devices"], check=True)[1].splitlines()
    devices = [p[0] for p in (line.split() for line in lines) if len(p) == 2 and p[1] == "device"]
    if not devices:
        raise BuildError("No online ADB devices found. "
                         "Connect a phone with USB/Wireless debugging enabled.")
    if len(devices) == 1:
        print(f"[OK] Auto-selected device: {devices[0]}")
        return devices[0]
    print("\nMultiple ADB devices connected:")
    for number, name in enumerate(devices, 1):
        print(f"  [{number}] {name}")
    pick = input(f"Select device number [1-{len(devices)}]: ").strip()
    if not pick.isdigit() or not 1 <= int(pick) <= len(devices):
        raise BuildError("Invalid device selection.")
    print(f"[OK] Using device: {devices[int(pick) - 1]}")
    return devices[int(pick) - 1]


def install_and_launch(adb, device, apk):
    def shell(*args):
        code, out, err = capture([adb, "-s", device, "shell", *args])
        return code, f"{out}\n{err}".strip()

    user = shell("am", "get-current-user")[1]
    user = user if user.isdigit() else "0"

    print(f"> Pushing APK to {device} (Android user {user})...")
    capture([adb, "-s", device, "push", apk, DEVICE_TMP_APK], check=True)
    try:
        _, out = shell("pm", "install", "--user", user, "-g", "-r", "-d", DEVICE_TMP_APK)
        print(f"  {out}")
        if "Success" not in out:
            if re.search("INSTALL_FAILED_(UPDATE_INCOMPATIBLE|VERSION_DOWNGRADE)", out):
                print("[WARN] The installed app has a different signature or a newer version.")
                if not confirm("Uninstall it first? Its saved logins and data will be deleted"):
                    raise BuildError("Not installed.")
                shell("pm", "uninstall", "--user", user, PACKAGE)
                _, out = shell("pm", "install", "--user", user, "-g", DEVICE_TMP_APK)
                print(f"  {out}")
            else:
                print("[WARN] Direct pm install reported an issue; trying adb install -r -d...")
                _, out, err = capture([adb, "-s", device, "install", "-r", "-d", apk])
                out = f"{out}\n{err}"
                print(f"  {out.strip()}")
            if "Success" not in out:
                raise BuildError("Install failed.")
    finally:
        shell("rm", "-f", DEVICE_TMP_APK)

    print(f"> Launching {MAIN_ACTIVITY}...")
    code, out = shell("am", "start", "--user", user, "-n", MAIN_ACTIVITY)
    if code != 0 or "Error" in out:
        raise BuildError(f"Launch failed. {out}")
    print(f"[OK] Installed and launched on {device}!")


def app_pid(adb, device):
    out = capture([adb, "-s", device, "shell", "pidof", "-s", PACKAGE])[1]
    if out:
        return out.split()[0]
    for line in capture([adb, "-s", device, "shell", "ps", "-A"])[1].splitlines():
        parts = line.split()
        if parts and parts[-1] == PACKAGE:
            return parts[1]
    return None


def stream_logs(adb, device):
    pid = app_pid(adb, device)
    if not pid:
        print(f"> App not running yet; launching {MAIN_ACTIVITY}...")
        capture([adb, "-s", device, "shell", "am", "start", "-n", MAIN_ACTIVITY])
        time.sleep(2)
        pid = app_pid(adb, device)
    if not pid:
        raise BuildError(f"Could not resolve PID for {PACKAGE}.")
    print(f"> Streaming logcat for {PACKAGE} (PID {pid}) - Ctrl+C to stop")
    run([adb, "-s", device, "logcat", f"--pid={pid}", "-v", "time"])


# ------------------------------------------------------------- GitHub release

def app_version():
    match = re.search(r'versionName\s*=\s*"([^"]+)"', GRADLE_FILE.read_text(encoding="utf-8"))
    if not match:
        raise BuildError(f"versionName not found in {GRADLE_FILE}")
    return match.group(1)


def check_github_login():
    if not shutil.which("gh"):
        raise BuildError("GitHub CLI (gh) is not installed. Get it from https://cli.github.com")
    login = capture(["gh", "api", "user", "--jq", ".login"], check=True)[1]
    if login.lower() != GITHUB_OWNER.lower():
        raise BuildError(f"gh is logged in as {login}, not {GITHUB_OWNER}. "
                         f"Run: gh auth switch --user {GITHUB_OWNER}")
    print(f"[OK] GitHub account: {login}")


def find_release(tag):
    """Return the draft or published release for this tag, or None."""
    out = capture(["gh", "release", "list", "--repo", GITHUB_REPO, "--limit", "100",
                   "--json", "tagName,isDraft"], check=True)[1]
    return next((r for r in json.loads(out) if r["tagName"] == tag), None)


def signing_cert(apk):
    tools = sorted((Path(os.environ.get("ANDROID_HOME", "")) / "build-tools").glob("*/apksigner.bat"),
                   key=lambda p: [int(n) for n in re.findall(r"\d+", p.parent.name)])
    if not tools:
        raise BuildError("apksigner not found in the Android SDK build-tools.")
    out = capture([tools[-1], "verify", "--print-certs", apk], check=True)[1]
    match = re.search(r"certificate SHA-256 digest: ([0-9a-f]{64})", out)
    if not match:
        raise BuildError("Could not read the APK's signing certificate.")
    return match.group(1)


def upload_release():
    check_github_login()
    tag = f"{TAG_PREFIX}{app_version()}"
    release = find_release(tag)
    if release and not release["isDraft"]:
        print(f"[WARN] {tag} is already published, so users will get this APK at once.")
        if not confirm("Replace its APK?"):
            raise BuildError("Nothing uploaded.")

    apk = build_release()
    if signing_cert(apk) != PUBLISHED_CERT_SHA256:
        print("[WARN] This APK is signed with a different key than versions 0.1 and 0.2.")
        print("       People who have those must uninstall the old app before installing it.")

    if not release:
        print(f"\n> Creating draft release {tag}...")
        capture(["gh", "release", "create", tag, "--repo", GITHUB_REPO, "--draft",
                 "--target", "main", "--title", tag, "--notes", ""], check=True)

    print(f"\n> Uploading {apk.name} to {tag} (replaces the old APK)...")
    if run(["gh", "release", "upload", tag, apk, "--repo", GITHUB_REPO, "--clobber"]).returncode != 0:
        raise BuildError("Upload failed. The old APK may already be removed, so run 3r again.")

    out = capture(["gh", "release", "view", tag, "--repo", GITHUB_REPO,
                   "--json", "url,isDraft,assets"], check=True)[1]
    info = json.loads(out)
    asset = next((a for a in info["assets"] if a["name"] == apk.name), None)
    with open(apk, "rb") as file:
        digest = "sha256:" + hashlib.file_digest(file, "sha256").hexdigest()
    if not asset or asset.get("digest") != digest:
        raise BuildError("The uploaded APK does not match the local file. Run 3r again.")
    print(f"[OK] Uploaded and verified ({'draft' if info['isDraft'] else 'published'}): {info['url']}")


# ----------------------------------------------------------------------- main

def main(argv):
    action = target = None
    words = [a.strip() for a in argv]
    if [w.lower() for w in words[:2]] == ["add", "sub"]:
        words[:2] = ["add-sub"]
    for word in words:
        if word.lower() in ("-h", "--help", "help"):
            print(__doc__ + MENU)
            return
        if word.lower() in ACTIONS:
            action = ACTIONS[word.lower()]
        else:
            target = word

    setup_environment()
    if not action:
        print(MENU)
        choice = input("Choose action [1-7 or 3r, default 1]: ").strip().lower() or "1"
        action = ACTIONS.get(choice)
        if not action:
            raise BuildError(f'Unknown action "{choice}".')

    if action == "3r":
        upload_release()
    elif action == "4":
        build_release()
    elif action == "5":
        build_debug()
    elif action == "6":
        sync_assets()
    elif action == "7":
        add_timetable()
    else:
        adb = find_adb()
        device = select_device(adb, target)
        if action == "2":
            stream_logs(adb, device)
        else:
            install_and_launch(adb, device, build_release() if action == "3" else build_debug())


if __name__ == "__main__":
    # Keep our messages in order with the output of Gradle, adb and gh.
    sys.stdout.reconfigure(line_buffering=True)
    try:
        main(sys.argv[1:])
    except BuildError as error:
        print(f"[ERROR] {error}")
        sys.exit(1)
    except (KeyboardInterrupt, EOFError):
        print()
        sys.exit(130)
