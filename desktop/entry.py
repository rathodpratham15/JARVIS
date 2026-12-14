"""PyInstaller entry point for the SAKHA desktop app."""
import sys

from jarvis.desktop_app import main

if __name__ == "__main__":
    sys.exit(main())
