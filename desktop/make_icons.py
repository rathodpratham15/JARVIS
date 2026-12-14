"""Create SAKHA.icns / SAKHA.ico from the app icon PNG (run by the build scripts)."""
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parent
src = root.parent / "frontend" / "public" / "icons" / "icon-512.png"
img = Image.open(src).convert("RGBA").resize((1024, 1024), Image.LANCZOS)
img.save(root / "SAKHA.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
img.save(root / "SAKHA.icns")
print("icons written")
