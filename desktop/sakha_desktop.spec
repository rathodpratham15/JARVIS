# PyInstaller spec for the SAKHA desktop app.  Build with:  pyinstaller desktop/sakha_desktop.spec
import os
import sys
from pathlib import Path

root = Path(SPECPATH)  # noqa: F821 - provided by PyInstaller
backend_src = str(root.parent / "backend" / "src")
is_mac = sys.platform == "darwin"
is_win = sys.platform == "win32"

datas = []
defaults = root / "desktop_defaults.json"      # written by the build script (holds the server address)
if defaults.exists():
    datas.append((str(defaults), "."))

hidden = ["jarvis.desktop_agent", "jarvis.services.os_control", "jarvis.core.desktop_link", "tkinter"]
if is_mac:
    hidden += ["pyautogui", "pyscreeze", "pymsgbox", "pytweening", "Quartz", "AppKit", "objc"]

a = Analysis(  # noqa: F821
    [str(root / "entry.py")],
    pathex=[backend_src],
    datas=datas,
    hiddenimports=hidden,
    excludes=["flask", "torch", "numpy", "insightface", "onnxruntime", "cv2", "scipy", "pandas"],
)
pyz = PYZ(a.pure)  # noqa: F821
exe = EXE(  # noqa: F821
    pyz, a.scripts, [] if (is_mac or is_win) else a.binaries,
    exclude_binaries=True if (is_mac or is_win) else False,
    name="SAKHA",
    console=False,
    icon=str(root / ("SAKHA.icns" if is_mac else "SAKHA.ico")) if (root / ("SAKHA.icns" if is_mac else "SAKHA.ico")).exists() else None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="SAKHA")  # noqa: F821
if is_mac:
    app = BUNDLE(  # noqa: F821
        coll,
        name="SAKHA.app",
        icon=str(root / "SAKHA.icns") if (root / "SAKHA.icns").exists() else None,
        bundle_identifier="com.sakha.desktop",
        info_plist={
            "CFBundleName": "SAKHA",
            "CFBundleDisplayName": "SAKHA",
            "CFBundleShortVersionString": "1.0.0",
            "NSHighResolutionCapable": True,
            "NSAppleEventsUsageDescription":
                "SAKHA needs to ask System Events which window is in front so it can return to it after you approve an action.",
            "NSScreenCaptureUsageDescription":
                "SAKHA captures your screen only while a task you started is running.",
        },
    )
