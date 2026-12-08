"""Gunicorn settings, loaded automatically from the backend directory.

macOS: gunicorn >= 27 starts a control-socket thread in the master. That thread touches
Foundation (NSString) while the master forks workers, and every worker aborts with
"+[NSString initialize] may have been in progress in another thread when fork() was called".
Gunicorn then reports an endless "Worker was sent SIGKILL! Perhaps out of memory?" loop.
We do not use the control socket, so turn it off.
"""
control_socket_disable = True
