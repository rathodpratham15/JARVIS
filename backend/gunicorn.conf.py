"""Gunicorn settings, loaded automatically from the backend directory.

macOS only: native libs (OpenCV, SciPy, Accelerate) initialise Objective-C classes in the
master process, and a forked worker then aborts with
"+[NSString initialize] may have been in progress in another thread when fork() was called",
which gunicorn reports as an endless "Worker was sent SIGKILL" restart loop.
This must be set in the master, before it forks, so wsgi.py is too late. No effect on Linux.
"""
import os

os.environ.setdefault("OBJC_DISABLE_INITIALIZE_FORK_SAFETY", "YES")
