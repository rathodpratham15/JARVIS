#!/usr/bin/env python3
"""Real-process smoke test for the SAKHA desktop agent.

Starts gunicorn (same flags as production), runs the *served* install.sh in an isolated HOME,
pairs the real CLI agent, then drives a Computer Use task that takes real screenshots through
the agent. Nothing is clicked or typed: the scripted model only asks for a screenshot, then
says done. The server pretends to have no screen, so success proves the agent did the work.

    python scripts/smoke_desktop_agent.py            # needs network (pip) and a desktop session
"""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import textwrap
import time
from pathlib import Path

import requests

BACKEND = Path(__file__).resolve().parents[1]
WSGI = '''
from jarvis.core import computer_use as cu
from jarvis.services import os_control as osc
_script = iter([{"action": "screenshot", "reason": "look"}, {"action": "done", "result": "smoke ok"}])
cu.ComputerUseManager._ask_vision = lambda self, *a, **k: next(_script)
osc.unavailable_reason = lambda: osc.HOSTED_MESSAGE      # the server has no screen of its own
from jarvis.web.app import create_app
app = create_app()
'''


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="sakha-smoke-"))
    home, work = tmp / "home", tmp / "work"
    home.mkdir(), work.mkdir()
    (work / "smoke_wsgi.py").write_text(WSGI)
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    env = {**os.environ, "JARVIS_AUTH_ENABLED": "false", "JARVIS_DESKTOP_DB": str(work / "agents.db"),
           "PYTHONPATH": f"{BACKEND / 'src'}:{work}", "BACKEND_URL": base}
    procs: list[subprocess.Popen] = []
    try:
        server = subprocess.Popen(
            [sys.executable, "-m", "gunicorn", "--bind", f"127.0.0.1:{port}", "--worker-class", "gthread",
             "--workers", "1", "--threads", "4", "--timeout", "120", "smoke_wsgi:app"],
            cwd=work, env=env, stdout=subprocess.DEVNULL, stderr=open(work / "server.log", "w"))
        procs.append(server)
        for _ in range(120):
            try:
                if requests.get(f"{base}/api/health", timeout=1).ok:
                    break
            except requests.RequestException:
                time.sleep(0.5)
        else:
            raise SystemExit("server did not start; see " + str(work / "server.log"))
        requests.post(f"{base}/api/permissions/grant-all", timeout=5)
        print("1. server up (gunicorn, 1 worker x 4 threads)")

        # refused before pairing
        r = requests.post(f"{base}/api/computer-use", json={"goal": "x"}, timeout=5)
        assert r.status_code == 409, r.text
        print("2. unpaired request refused with guidance:", r.json()["error"][:60], "...")

        requests.post(f"{base}/api/desktop/consent", json={"accept": True}, timeout=5)
        code = requests.post(f"{base}/api/desktop/pair-code", timeout=5).json()["code"]
        agent_env = {**os.environ, "HOME": str(home), "SAKHA_SKIP_SERVICE": "1", "SAKHA_AGENT_CONFIG": str(home / ".sakha" / "agent.json")}
        agent_env.pop("PYTHONPATH", None)
        script = requests.get(f"{base}/api/desktop/agent/install.sh", timeout=5).text
        print("3. running the served install.sh in an isolated HOME (pip install, can take a minute)...")
        inst = subprocess.run(["sh", "-s", "--", code], input=script, text=True, env=agent_env,
                              capture_output=True, timeout=900)
        print(textwrap.indent((inst.stdout + inst.stderr).strip()[-600:], "   | "))
        assert inst.returncode == 0, "installer failed"

        agent = subprocess.Popen([str(home / ".sakha" / "sakha-agent"), "run"], env=agent_env,
                                 stdout=open(work / "agent.log", "w"), stderr=subprocess.STDOUT)
        procs.append(agent)
        for _ in range(40):
            if requests.get(f"{base}/api/desktop/status", timeout=5).json()["online"]:
                break
            time.sleep(0.5)
        else:
            raise SystemExit("agent never came online; see " + str(work / "agent.log"))
        print("4. agent online (separate process, installed from the served package)")

        r = requests.post(f"{base}/api/computer-use", json={"goal": "smoke"}, timeout=5)
        assert r.status_code == 202, r.text
        tid = r.json()["task_id"]
        for _ in range(120):
            t = requests.get(f"{base}/api/computer-use/{tid}", timeout=10).json()
            if t["status"] in ("done", "failed"):
                break
            time.sleep(0.5)
        assert t["status"] == "done", t
        shot = max((st.get("screenshot") or "" for st in t["steps"]), key=len)
        assert len(shot) > 5000, "expected a real screenshot from the agent"
        print(f"5. task done in {len(t['steps'])} steps; real screenshot received ({len(shot)//1024} KB base64)")
        print("SMOKE TEST PASSED")
        return 0
    finally:
        for p in procs:
            p.terminate()
        print("logs:", work)


if __name__ == "__main__":
    sys.exit(main())
