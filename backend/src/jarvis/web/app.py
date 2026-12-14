"""Flask app exposing the chat pipeline + face/scene analysis over HTTP.

Replaces the legacy 1743-line `web_server.py`. Voice/system endpoints are
intentionally not ported here yet — voice depends on local hardware and
system control will follow in its own phase.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
import urllib.parse

from flask import Flask, g, has_request_context, request, send_file
from flask_cors import CORS
from werkzeug.utils import secure_filename

from jarvis.ai import EmotionAnalyzer, KnowledgeBase
from jarvis.services.google import GoogleServiceBundle
from jarvis.core.action_engine import ActionEngine
from jarvis.core.auth import AuthManager
from jarvis.core.contacts import ContactStore
from jarvis.core.intent_parser import IntentParser
from jarvis.core.llm_core import LLMCore
from jarvis.core.chat_tools import spoken_verdict
from jarvis.core.tool_definitions import (
    BACKGROUND_TASK_TOOL,
    COMPUTER_TASK_TOOL,
    SENSITIVE_TOOLS,
    TOOLS,
    tool_call_to_intent,
)
from jarvis.core.agent import ReActAgent
from jarvis.core.task_manager import TaskManager
from jarvis.core.memory import Memory
from jarvis.core.reminders import RemindersStore
from jarvis.core.contacts import ContactStore
from jarvis.core.semantic_memory import SemanticMemory
from jarvis.dashboard import NotesStore, SettingsStore
from jarvis.dashboard.settings import SERVER_WIDE_KEYS
from jarvis.core.permissions import Permission, PermissionsManager
from jarvis.plugins import PluginManager

# Hardware/platform-dependent — may not be available in cloud deployments
try:
    from jarvis.speech import Synthesizer, Transcriber
    _speech_available = True
except Exception:
    Synthesizer = None  # type: ignore[assignment,misc]
    Transcriber = None  # type: ignore[assignment,misc]
    _speech_available = False

try:
    from jarvis.system import ActionController
    _system_available = True
except Exception:
    ActionController = None  # type: ignore[assignment,misc]
    _system_available = False

try:
    from jarvis.vision.faces import FaceRecognitionEngine, format_recognition_result
    _face_available = True
except Exception:
    FaceRecognitionEngine = None  # type: ignore[assignment,misc]
    format_recognition_result = None  # type: ignore[assignment]
    _face_available = False

try:
    from jarvis.vision.scenes import SceneAnalyzer
    from jarvis.vision.history import SceneHistoryStore
    _scene_available = True
except Exception:
    SceneAnalyzer = None  # type: ignore[assignment,misc]
    SceneHistoryStore = None  # type: ignore[assignment,misc]
    _scene_available = False

_vision_available = _face_available or _scene_available

logger = logging.getLogger(__name__)


def _build_context(memory: Memory, n: int = 5, query: str = "",
                   sem: "SemanticMemory | None" = None,
                   user_id: "str | None" = None) -> "str | None":
    if query and sem and sem.available:
        relevant = sem.search(query, limit=n)
        if relevant:
            return " || ".join(f"User: {r['user_input']} | Assistant: {r['response']}" for r in relevant)
    recent = memory.recent(limit=n, user_id=user_id)
    if not recent:
        return None
    return " || ".join(f"User: {r['user_input']} | Assistant: {r['response']}" for r in recent)


def _strip_env_whitespace() -> list[str]:
    """Trim stray leading/trailing whitespace from environment values.

    A pasted dashboard value like `JARVIS_AUTH_DB= /app/data/auth.db` (note the
    space) is a *relative* path, so the app silently created a folder named " "
    and wrote its database to the container's ephemeral disk, losing it on every
    deploy. No setting here is meaningful with surrounding whitespace.
    Returns the names that were fixed.
    """
    fixed = []
    for key, value in list(os.environ.items()):
        trimmed = value.strip()
        if trimmed != value:
            os.environ[key] = trimmed
            fixed.append(key)
    if fixed:
        logger.warning(
            "Trimmed stray whitespace from environment variable(s): %s - fix them in your host's settings",
            ", ".join(sorted(fixed)),
        )
    return fixed


def _storage_report() -> dict:
    """Describe where data is stored and whether it survived the last restart.

    Keeps a boot counter inside data/. If it reads 1 after a redeploy, the folder
    was empty at start-up, i.e. it is not on a persistent volume.
    """
    data_dir = os.path.abspath("data")
    counter = os.path.join(data_dir, ".boot_count")
    boots = 1
    try:
        with open(counter) as fh:
            boots = int(fh.read().strip() or 0) + 1
    except (OSError, ValueError):
        pass
    try:
        with open(counter, "w") as fh:
            fh.write(str(boots))
    except OSError:
        pass
    report = {
        "data_dir": data_dir,
        "on_mount": os.path.ismount(data_dir),
        "boots": boots,
        "memory_db": os.path.abspath(os.getenv("JARVIS_DB", "data/memory.db")),
        "auth_db": os.path.abspath(os.getenv("JARVIS_AUTH_DB", "data/auth.db")),
    }
    logger.warning("Storage: %s", report)
    if not report["on_mount"]:
        logger.warning(
            "data/ (%s) is not a mounted volume - on Railway/containers every deploy will wipe "
            "chats and accounts unless JARVIS_DB / JARVIS_AUTH_DB point at a volume.", data_dir)
    return report


def create_app() -> Flask:
    _strip_env_whitespace()
    # Ensure the local data/ directory exists so relative-path SQLite stores
    # can open their files on a fresh container (ephemeral FS starts empty).
    os.makedirs("data", exist_ok=True)
    _storage = _storage_report()

    app = Flask(__name__)
    _app_started_at = time.time()
    _default_origins = (
        "http://localhost:5173,http://localhost:3000,"
        "https://jarvis.pratham.click,"
        "https://sakha.pratham.click,"
        "capacitor://localhost,https://localhost,http://localhost"
    )
    _allowed_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", _default_origins).split(",") if o.strip()]
    CORS(app, resources={
        r"/api/*":   {"origins": _allowed_origins},
        r"/auth/*":  {"origins": _allowed_origins},
        r"/scim/*":  {"origins": _allowed_origins},
    }, supports_credentials=True)

    # ── Auth (opt-in via JARVIS_AUTH_ENABLED=true) ────────────────────────
    _auth_enabled = os.getenv("JARVIS_AUTH_ENABLED", "false").lower() in ("1", "true", "yes")
    _auth_mgr = AuthManager(
        db_path=os.getenv("JARVIS_AUTH_DB", "data/auth.db"),
        secret=os.getenv("JARVIS_AUTH_SECRET", ""),
    )
    from jarvis.core import signing as _signing
    _signing.configure(_auth_mgr._secret)
    _google_client_id = os.getenv("GOOGLE_CLIENT_ID", "")
    _allowed_emails_raw = os.getenv("JARVIS_ALLOWED_EMAILS", "")
    _allowed_emails: set[str] = {
        e.strip().lower() for e in _allowed_emails_raw.split(",") if e.strip()
    }

    if _auth_enabled:
        _admin_pass = os.getenv("JARVIS_ADMIN_PASSWORD", "")
        _auth_mgr.ensure_admin(username="admin", password=_admin_pass)
        logger.info(
            "Auth enabled — Google OAuth: %s, allowed emails: %s",
            "yes" if _google_client_id else "no",
            _allowed_emails or "any",
        )
    else:
        logger.info("Auth disabled (set JARVIS_AUTH_ENABLED=true to enable)")

    def _uid() -> "str | None":
        """Return the current request's user ID, or None when auth is disabled."""
        return getattr(request, "current_user", {}).get("sub") if _auth_enabled else None

    def _user_display_name() -> str:
        """Return the logged-in user's display name (prefers Google/SSO full name over username)."""
        user = getattr(request, "current_user", {}) if _auth_enabled else {}
        return (user.get("display_name") or user.get("username") or "").strip()

    def _is_admin() -> bool:
        """True when auth is off (single-user install) or the caller is an admin."""
        if not _auth_enabled:
            return True
        return getattr(request, "current_user", {}).get("role") == "admin"

    def _admin_only():
        """Error response for host-level features (server desktop, plugin code)."""
        if _is_admin():
            return None
        return {"error": "This action controls the host server and requires an admin account."}, 403

    def _prompt_with_capabilities() -> str:
        """Base system prompt with the *current user's* capability summary."""
        base = llm.system_prompt.split("\n\n## Your active capabilities")[0]
        return base + "\n\n" + permissions.capability_summary(user_id=_uid())

    def _spotify_for_request():
        """Spotify service bound to the current user's own tokens."""
        return _spotify_svc.for_user(_uid())

    def _ha_for_request():
        """Home Assistant client for the current user.

        With auth enabled only the user's own saved URL/token are used, never
        the server environment, so one account can't reach another's home.
        """
        from jarvis.services.home_assistant import HomeAssistantService
        uid = _uid()
        if uid:
            return HomeAssistantService(
                url=settings.get("ha_url", "", user_id=uid),
                token=settings.get("ha_token", "", user_id=uid),
            )
        return _ha_svc

    # ── Google OAuth integration ──────────────────────────────────────────
    _google_client_id_oauth = os.getenv("GOOGLE_CLIENT_ID", "")
    _google_client_secret = os.getenv("GOOGLE_CLIENT_SECRET", "")
    # FRONTEND_URL may list several sites, comma-separated; the first is the default place to
    # send users back to after an SSO / OAuth round trip.
    _frontend_urls = [
        u.strip().rstrip("/") for u in os.getenv("FRONTEND_URL", "http://localhost:5173").split(",") if u.strip()
    ] or ["http://localhost:5173"]
    _frontend_url = _frontend_urls[0]
    _backend_url = os.getenv("BACKEND_URL", "").strip().rstrip("/") or "http://localhost:5050"

    _google_svc: "GoogleServiceBundle | None" = None
    if _google_client_id_oauth and _google_client_secret:
        try:
            _google_svc = GoogleServiceBundle(
                db_path=os.getenv("JARVIS_AUTH_DB", "data/auth.db"),
                client_id=_google_client_id_oauth,
                client_secret=_google_client_secret,
            )
            logger.info("Google integration enabled (Gmail + Calendar + Drive)")
        except Exception as _ge:
            logger.warning("Google integration unavailable: %s", _ge)

    import secrets as _secrets_mod
    import time as _time_mod
    _oauth_states: dict[str, tuple[str, float]] = {}  # state → (user_id, expiry)
    _spotify_oauth_states: dict[str, tuple[float, str | None]] = {}  # state → (expiry, user id)

    _GOOGLE_SCOPES = [
        "openid",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/calendar",
        "https://www.googleapis.com/auth/drive",
        "https://www.googleapis.com/auth/contacts.readonly",
    ]

    _PUBLIC_ROUTES = {
        "/api/auth/login", "/api/auth/signup", "/api/auth/refresh",
        "/api/auth/google", "/api/auth/config", "/api/health",
        "/api/google/callback", "/api/face/image", "/api/spotify/callback",
        # SSO / SAML / Microsoft OIDC — must be public (browser redirect flows)
        "/auth/saml/metadata", "/auth/saml/login", "/auth/saml/acs", "/auth/saml/slo",
        "/auth/microsoft/login", "/auth/microsoft/callback",
        # Static assets served by Flask (not Vite) must not require auth
        "/favicon.ico",
    }

    # Endpoints a scanner token (type="scanner", scope="identify") may access.
    _SCANNER_ALLOWED = {"/api/face/identify", "/api/camera/recognize"}

    # SCIM endpoints use their own Bearer-token auth, not the SAKHA JWT
    def _is_scim(path: str) -> bool:
        return path.startswith("/scim/")

    # Apply auth globally via before_request
    @app.before_request
    def _check_auth():
        if not _auth_enabled:
            return
        if request.method == "OPTIONS":
            return
        if request.path in _PUBLIC_ROUTES:
            return
        if _is_scim(request.path):
            return  # SCIM routes enforce their own Bearer token
        if request.path.startswith("/api/desktop/agent/"):
            return  # the desktop agent authenticates with its own paired token
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            # <img src> cannot send headers: allow ?token=<access token> for captures only.
            qtoken = request.args.get("token", "") if request.path.startswith("/api/captures/") else ""
            qpayload = _auth_mgr.decode_access_token(qtoken) if qtoken else None
            if qpayload is not None and qpayload.get("type") == "access":
                request.current_user = qpayload  # type: ignore[attr-defined]
                return
            return {"error": "unauthorized"}, 401
        token = auth_header[7:]
        payload = _auth_mgr.decode_access_token(token)
        if payload is None:
            return {"error": "token expired or invalid"}, 401
        # Scanner tokens may only hit identify endpoints — block everything else.
        if payload.get("type") == "scanner":
            if request.path not in _SCANNER_ALLOWED:
                return {"error": "scanner token: insufficient scope"}, 403
            request.current_user = payload  # type: ignore[attr-defined]
            return
        # For regular JWTs re-read role from DB so role changes take effect
        # immediately without requiring a new login.
        live_user = _auth_mgr.get_user_by_id(payload.get("sub", ""))
        if live_user:
            payload = {
                **payload,
                "role": live_user["role"],
                "display_name": live_user.get("display_name") or payload.get("display_name"),
                "onboarding_complete": bool(live_user.get("onboarding_complete", False)),
                "use_case": live_user.get("use_case"),
            }
        request.current_user = payload  # type: ignore[attr-defined]

    from jarvis.core.push_store import PushTokenStore
    from jarvis.services.push_service import PushService
    push_store = PushTokenStore(db_path=os.getenv("JARVIS_PUSH_DB", "data/push_tokens.db"))
    push_service = PushService(token_store=push_store)

    notes = NotesStore(db_path=os.getenv("JARVIS_NOTES_DB", "data/notes.db"))
    reminders = RemindersStore(db_path=os.getenv("JARVIS_REMINDERS_DB", "data/reminders.db"))
    contacts = ContactStore(db_path=os.getenv("JARVIS_CONTACTS_DB", "data/contacts.db"))
    settings = SettingsStore(path=os.getenv("JARVIS_SETTINGS", "data/settings.json"))
    knowledge = KnowledgeBase(db_path=os.getenv("JARVIS_KNOWLEDGE_DB", "data/knowledge.db"))
    emotion = EmotionAnalyzer()

    memory = Memory(db_path=os.getenv("JARVIS_DB", "data/memory.db"))
    sem_memory = SemanticMemory(db_path=os.getenv("JARVIS_DB", "data/memory.db"))

    parser = IntentParser()
    llm = LLMCore()
    # Override model from persisted user settings (takes precedence over env default,
    # but not over JARVIS_LLM_MODEL env var which LLMCore already applied).
    _saved_model = settings.get("llm_model", "")
    if _saved_model and not os.getenv("JARVIS_LLM_MODEL"):
        llm.model = _saved_model
    permissions = PermissionsManager(settings_path=os.getenv("JARVIS_SETTINGS", "data/settings.json"))
    contacts = ContactStore(db_path=os.getenv("JARVIS_CONTACTS_DB", "data/contacts.db"))

    from jarvis.services.spotify import SpotifyService
    from jarvis.services.home_assistant import HomeAssistantService
    _spotify_svc = SpotifyService(token_path=os.getenv("SPOTIFY_TOKEN_PATH", "data/spotify_tokens.json"))
    _ha_svc = HomeAssistantService()

    actions = ActionEngine(
        notes_store=notes,
        reminders_store=reminders,
        contacts_store=contacts,
        settings_store=settings,
        llm=llm,
        permissions=permissions,
        google_service=_google_svc,
        spotify_service=_spotify_svc,
        ha_service=_ha_svc,
    )
    from jarvis.core.gemini_pool import GeminiKeyPool
    from jarvis.core.vision_provider import VisionProviderChain
    _gemini_pool = GeminiKeyPool.from_env()
    _vision_chain = VisionProviderChain.from_env(gemini_pool=_gemini_pool)

    # Agent/background-task tool calls need reliable JSON function calling.
    # Groq's llama models emit bare <function=name> XML with no args for long-text
    # tools (save_note, search), so we prefer OpenAI or Gemini for agent tasks.
    # JARVIS_AGENT_PROVIDER overrides; without it, auto-detect picks OpenAI first.
    from jarvis.core.providers import select_provider as _sel, resolve_api_key as _res
    _agent_prov = _sel("JARVIS_AGENT_PROVIDER")
    _agent_key = _res(_agent_prov)
    if _agent_key and _agent_prov.name != llm.provider.name:
        _agent_tool_model = os.getenv("JARVIS_AGENT_MODEL") or _agent_prov.default_chat_model
        if _agent_prov.name == "gemini" and _gemini_pool is not None:
            # Reuse the rotating key pool so 429s auto-rotate to the next key
            _agent_tool_client = _gemini_pool
        else:
            from openai import OpenAI as _OAI
            _akw: dict = {"api_key": _agent_key}
            if _agent_prov.base_url:
                _akw["base_url"] = _agent_prov.base_url
            _agent_tool_client = _OAI(**_akw)
        logger.info("Agent tool calls: provider=%s model=%s", _agent_prov.name, _agent_tool_model)
    else:
        _agent_tool_client = llm.client
        _agent_tool_model = llm.model

    agent = ReActAgent(
        llm=llm,
        actions=actions,
        tool_client=_agent_tool_client,
        tool_model=_agent_tool_model,
    )
    task_mgr = TaskManager(agent=agent, memory=memory, sem_memory=sem_memory)

    # ── chat -> background agent task ─────────────────────────────────
    _MAX_ACTIVE_CHAT_TASKS = 3

    def _start_background_task(intent: dict) -> str:
        """Action handler for the start_background_task chat tool."""
        goal = (intent.get("goal") or "").strip()
        if not goal:
            return "What should I work on in the background?"
        uid_ = intent.get("_user_id")
        active = [
            t for t in task_mgr.list_all(user_id=uid_)
            if t["status"] in ("pending", "running")
        ]
        if len(active) >= _MAX_ACTIVE_CHAT_TASKS:
            return (
                f"You already have {len(active)} background tasks running. "
                "Tell the user to wait for one to finish (or cancel one on the Agent Tasks page) "
                "before starting another."
            )
        task_id = task_mgr.submit(goal, max_steps=8, user_id=uid_)
        if has_request_context():
            g.background_task_id = task_id
        return (
            f"Background task started (id {task_id[:8]}). It runs on its own and its full result "
            "will appear in this chat when it finishes, usually within a minute or two. "
            "Tell the user it has started and what it is searching for. "
            "Do NOT invent or guess any results yourself."
        )

    actions.actions["background_task"] = _start_background_task

    def _deliver_task_result(task) -> None:
        """Post a finished chat-started task back into its conversation."""
        if task.status.value == "done" and task.result is not None:
            body = (task.result.final_answer or "").strip() or (
                "The background task finished but did not produce an answer."
            )
        else:
            body = f"The background task could not be completed: {task.error or 'unknown error'}"
        interaction_id, _ = memory.store_interaction_conv(
            user_input=f"Background task: {task.goal}",
            response=body,
            intent_type="background_agent",
            metadata={"task_id": task.id},
            user_id=task.user_id,
            conversation_id=task.conversation_id,
        )
        sem_memory.index_interaction(interaction_id, task.goal, user_id=task.user_id)

    task_mgr.on_complete = _deliver_task_result

    # ── chat tools for Notes / Reminders / Memory / My Contacts / Computer Use ──
    from jarvis.core.chat_tools import build_handlers as _build_chat_tool_handlers

    def _chat_enrolled_people() -> list[dict]:
        engine = _face_engine()
        if engine is None:
            return []
        ns = _current_namespace()
        return [_person_to_dict(p, ns) for p in engine.known_faces]

    def _chat_start_computer_task(goal: str, uid: str | None) -> str:
        if not permissions.is_granted(Permission.COMPUTER_USE, user_id=uid):
            return "Computer Use is not enabled. Turn it on in Settings first."
        _task_id, err, _ = _begin_computer_task(goal, uid)
        if err:
            return err
        return (
            "Computer task started. The user can watch it live on the Computer Use page. "
            "Do not claim it has finished."
        )

    actions.actions.update(
        _build_chat_tool_handlers(
            notes=notes,
            reminders=reminders,
            enrolled_people=_chat_enrolled_people,
            start_computer_task=_chat_start_computer_task,
            require_user=_auth_enabled,
        )
    )

    from jarvis.core.computer_use import ComputerUseManager
    _cu_client = _gemini_pool or llm.client
    vision_model = os.getenv("JARVIS_VISION_MODEL", "models/gemini-3.6-flash" if _gemini_pool else "openai/gpt-oss-120b")
    # Claude can read the screen instead of Gemini: JARVIS_COMPUTER_USE_PROVIDER=anthropic
    # (+ ANTHROPIC_API_KEY; model via JARVIS_COMPUTER_USE_MODEL).
    _cu_anthropic = None
    _cu_anthropic_model = None
    if os.getenv("JARVIS_COMPUTER_USE_PROVIDER", "").strip().lower() == "anthropic":
        _anth_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
        if not _anth_key:
            logger.warning("JARVIS_COMPUTER_USE_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set; using the default provider")
        else:
            try:
                import anthropic as _anthropic_sdk
                _cu_anthropic = _anthropic_sdk.Anthropic(api_key=_anth_key, max_retries=1, timeout=60.0)
                _cu_anthropic_model = os.getenv("JARVIS_COMPUTER_USE_MODEL", "claude-sonnet-5-5").strip()
                logger.info("Computer Use will use Claude (%s)", _cu_anthropic_model)
            except ImportError:
                logger.warning("anthropic package not installed; using the default Computer Use provider")
    try:
        _cu_max_steps = max(5, min(100, int(os.getenv("JARVIS_COMPUTER_USE_MAX_STEPS", "20"))))
    except ValueError:
        _cu_max_steps = 20
    cu_mgr = ComputerUseManager(
        max_steps=_cu_max_steps,
        llm_client=_cu_client, vision_model=vision_model,
        anthropic_client=_cu_anthropic, anthropic_model=_cu_anthropic_model,
    )

    # ── desktop agent link (Computer Use on the user's own computer) ───────
    from jarvis.core.desktop_link import CONSENT_TEXT, AgentStore, DesktopHub, RemoteDesktop

    try:
        if int(os.getenv("WEB_CONCURRENCY", "1")) > 1:
            logger.warning(
                "WEB_CONCURRENCY>1: tasks, pairing codes and the desktop command queue live in this "
                "process's memory. Run a single worker (--workers 1 --threads N) or Computer Use "
                "and background tasks will misbehave."
            )
    except ValueError:
        pass
    desktop_store = AgentStore(db_path=os.getenv("JARVIS_DESKTOP_DB", "data/desktop_agents.db"))
    desktop_hub = DesktopHub()

    def _ukey(uid: str | None) -> str:
        return uid or "_local"

    def _begin_computer_task(goal: str, uid: str | None) -> tuple[str | None, str | None, int]:
        """Start a Computer Use task on the right computer.

        Returns (task_id, error, http_status). A paired desktop agent wins; otherwise the
        server's own screen is used, for admins only.
        """
        from jarvis.services.os_control import unavailable_reason
        if desktop_hub.is_online(_ukey(uid)):
            return cu_mgr.submit(goal, user_id=uid, desktop=RemoteDesktop(desktop_hub, _ukey(uid))), None, 202
        if not _is_admin():
            return None, (
                "Your computer is not connected. Install the SAKHA desktop app and connect it "
                "from the Computer Use page."
            ), 409
        why = unavailable_reason()
        if why:
            return None, why, 409
        return cu_mgr.submit(goal, user_id=uid), None, 202

    from jarvis.core.scheduler import Scheduler
    sched = Scheduler(
        task_manager=task_mgr,
        db_path=os.getenv("JARVIS_SCHEDULER_DB", "data/scheduler.db"),
        push_service=push_service,
    )
    sched.start()
    # Wire scheduler into action engine now that it exists
    actions._scheduler = sched

    # Append permissions summary to system prompt so SAKHA knows its capabilities
    llm.system_prompt = llm.system_prompt + "\n\n" + permissions.capability_summary()

    plugins = PluginManager(plugins_dir=os.getenv("JARVIS_PLUGINS_DIR", "plugins"))
    plugins.discover()

    # ── Per-user face engine pool ──────────────────────────────────────────
    # Each authenticated user (and each organizer whose scanner token is used)
    # gets their own isolated FaceRecognitionEngine backed by a private
    # data/faces/<user_id>/ directory.  The InsightFace ONNX models are
    # loaded once globally (see faces._get_shared_app) and shared — only
    # the face embedding data is per-user.
    import threading as _threading
    _face_engines: dict[str, "FaceRecognitionEngine"] = {}
    _face_engines_lock = _threading.Lock()
    _face_base_dir = Path(os.getenv("JARVIS_FACE_DIR", "data/faces"))
    _face_tolerance = float(os.getenv("JARVIS_FACE_TOLERANCE", "0.5"))

    def _get_face_engine(namespace: str) -> "FaceRecognitionEngine | None":
        """Return (creating if needed) the FaceRecognitionEngine for `namespace`.

        `namespace` is the user_id of the authenticated user, or the
        organizer_id embedded in a scanner token.  Returns None when
        InsightFace is unavailable.
        """
        if not _face_available:
            return None
        with _face_engines_lock:
            if namespace not in _face_engines:
                user_dir = _face_base_dir / namespace
                engine = FaceRecognitionEngine(
                    data_dir=user_dir,
                    tolerance=_face_tolerance,
                )
                if getattr(engine, "_app", None) is None:
                    logger.warning("InsightFace unavailable for namespace %s", namespace)
                    return None
                _face_engines[namespace] = engine
            return _face_engines[namespace]

    def _current_namespace() -> str:
        """Return the face DB namespace for the current request.

        For regular JWTs: the user's own sub (user_id).
        For scanner tokens: also sub, which is set to organizer_id at
        token creation — so the scanner searches only that organizer's DB.
        """
        user = getattr(request, "current_user", {})
        return user.get("sub", "anonymous")

    # Convenience: face_engine for the current request (None when unavailable)
    def _face_engine() -> "FaceRecognitionEngine | None":
        return _get_face_engine(_current_namespace())

    scene_analyzer = SceneAnalyzer(vision_chain=_vision_chain) if _scene_available and _vision_chain else (SceneAnalyzer() if _scene_available else None)
    scene_history = SceneHistoryStore(
        db_path=os.getenv("JARVIS_VISION_HISTORY_DB", "data/vision_history.db"),
    ) if _scene_available else None
    captures_dir = Path(os.getenv("JARVIS_CAPTURES_DIR", "data/captures"))
    captures_dir.mkdir(parents=True, exist_ok=True)

    def _capture_owner() -> str:
        """Folder name for the caller's captures (their user id, or 'anonymous')."""
        import re as _re_cap
        return _re_cap.sub(r"[^A-Za-z0-9_-]", "_", str(_uid() or "anonymous"))[:64]

    def _user_captures_dir() -> Path:
        d = captures_dir / _capture_owner()
        d.mkdir(parents=True, exist_ok=True)
        return d

    from jarvis.core.vision_osint_store import VisionOsintStore
    vision_osint_store = VisionOsintStore(db_path=os.getenv("JARVIS_VISION_OSINT_DB", "data/vision_osint.db"))

    # ── Per-user discovery store pool ─────────────────────────────────────
    from jarvis.core.discovery_store import DiscoveryStore
    _discovery_stores: dict[str, DiscoveryStore] = {}
    _discovery_stores_lock = _threading.Lock()
    _discovery_base_dir = Path(os.getenv("JARVIS_DISCOVERY_DIR", "data/discoveries"))

    def _get_discovery_store(user_id: str) -> DiscoveryStore:
        with _discovery_stores_lock:
            if user_id not in _discovery_stores:
                _discovery_stores[user_id] = DiscoveryStore(
                    _discovery_base_dir / f"{user_id}.db"
                )
            return _discovery_stores[user_id]

    def _discovery_store() -> DiscoveryStore:
        user = getattr(request, "current_user", {})
        return _get_discovery_store(user.get("sub", "anonymous"))
    system_controller = ActionController(
        log_path=os.getenv("JARVIS_SYSTEM_LOG", "logs/system_actions.jsonl"),
    ) if _system_available else None
    transcriber = Transcriber() if _speech_available else None
    synthesizer = Synthesizer() if _speech_available else None

    _start_reminder_poller(reminders, push_service=push_service)

    # ── auth endpoints ────────────────────────────────────────────────────

    @app.post("/api/auth/login")
    def auth_login() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        username = (payload.get("username") or "").strip()
        password = payload.get("password") or ""
        if not username or not password:
            return {"error": "username and password are required"}, 400
        user = _auth_mgr.verify_password(username, password)
        if user is None:
            return {"error": "invalid credentials"}, 401
        tokens = _auth_mgr.create_tokens(user)
        return {**tokens, "user": user}, 200

    @app.post("/api/auth/signup")
    def auth_signup() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        username = (payload.get("username") or "").strip()
        email = (payload.get("email") or "").strip().lower()
        password = payload.get("password") or ""
        if not username or not password:
            return {"error": "username and password are required"}, 400
        if len(password) < 6:
            return {"error": "password must be at least 6 characters"}, 400
        try:
            user = _auth_mgr.create_user(username, password, role="user", email=email)
        except Exception:
            return {"error": "username already taken"}, 409
        tokens = _auth_mgr.create_tokens(user)
        logger.info("New user signed up: %s", username)
        return {**tokens, "user": user}, 201

    @app.post("/api/auth/google")
    def auth_google() -> tuple[dict, int]:
        """Exchange a Google ID token for SAKHA JWT tokens.

        Body: { "token": "<Google ID token from frontend>" }
        """
        if not _google_client_id:
            return {"error": "Google OAuth is not configured on this server"}, 501

        payload = request.get_json(silent=True) or {}
        id_token_str = (payload.get("token") or "").strip()
        if not id_token_str:
            return {"error": "token is required"}, 400

        try:
            from google.oauth2 import id_token as _id_token
            from google.auth.transport import requests as _grequests
            idinfo = _id_token.verify_oauth2_token(
                id_token_str, _grequests.Request(), _google_client_id
            )
        except ValueError as exc:
            logger.warning("Google token verification failed: %s", exc)
            return {"error": "invalid Google token"}, 401

        email = idinfo.get("email", "").lower()
        if not email or not idinfo.get("email_verified"):
            return {"error": "Google account email not verified"}, 401

        if _allowed_emails and email not in _allowed_emails:
            logger.warning("Login attempt from non-allowed email: %s", email)
            return {"error": "this Google account is not authorised to access SAKHA"}, 403

        user = _auth_mgr.create_or_get_google_user(
            email=email,
            name=idinfo.get("name", email.split("@")[0]),
            google_sub=idinfo["sub"],
        )
        tokens = _auth_mgr.create_tokens(user)
        return {**tokens, "user": user}, 200

    @app.post("/api/auth/refresh")
    def auth_refresh() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        refresh_token = (payload.get("refresh_token") or "").strip()
        if not refresh_token:
            return {"error": "refresh_token is required"}, 400
        tokens = _auth_mgr.refresh_access_token(refresh_token)
        if tokens is None:
            return {"error": "invalid or expired refresh token"}, 401
        return tokens, 200

    @app.post("/api/auth/logout")
    def auth_logout() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        refresh_token = payload.get("refresh_token") or ""
        if refresh_token:
            _auth_mgr.revoke_refresh_token(refresh_token)
        return {"ok": True}, 200

    @app.post("/api/auth/make-admin")
    def auth_make_admin() -> tuple[dict, int]:
        """Promote the calling user to admin.

        Requires JARVIS_ADMIN_SECRET env var to be set and the correct
        secret in the request body.  Set the env var in Railway Variables,
        call this endpoint once, then remove the env var.
        """
        admin_secret = os.getenv("JARVIS_ADMIN_SECRET", "")
        if not admin_secret:
            return {"error": "JARVIS_ADMIN_SECRET is not configured"}, 403
        body = request.get_json(silent=True) or {}
        if body.get("secret") != admin_secret:
            return {"error": "invalid secret"}, 403
        user = getattr(request, "current_user", None)
        if not user:
            return {"error": "not authenticated"}, 401
        user_id = user.get("sub")
        with _auth_mgr._connect() as conn:
            cur = conn.execute("UPDATE users SET role='admin' WHERE id=?", (user_id,))
            rows_changed = cur.rowcount
        if rows_changed == 0:
            return {
                "error": "user not found in DB",
                "user_id": user_id,
                "hint": "auth DB path mismatch — check JARVIS_AUTH_DB env var",
                "db_path": str(_auth_mgr.db_path),
            }, 404
        return {"success": True, "user_id": user_id, "role": "admin", "db_path": str(_auth_mgr.db_path)}, 200

    @app.get("/api/auth/me")
    def auth_me() -> tuple[dict, int]:
        user = getattr(request, "current_user", None)
        if user is None:
            return {"error": "not authenticated"}, 401
        out = dict(user)
        uid = out.get("sub") or out.get("id")
        out["id"] = uid
        if _auth_mgr is not None and uid and out.get("type") != "scanner":
            live = _auth_mgr.get_user_by_id(uid)
            if live:
                out.update({k: live.get(k) for k in (
                    "username", "email", "role", "display_name", "use_case",
                    "onboarding_complete", "onboarding_step")})
        return {"user": out}, 200

    @app.patch("/api/user/profile")
    def update_user_profile() -> tuple[dict, int]:
        """Update the current user's profile and mark onboarding complete."""
        user = getattr(request, "current_user", None)
        if user is None:
            return {"error": "not authenticated"}, 401
        if _auth_mgr is None:
            return {"error": "auth not configured"}, 500
        body = request.get_json(silent=True) or {}
        uid = user.get("sub") or user.get("id")
        existing = _auth_mgr.get_user_by_id(uid)
        if existing is None:
            return {"error": "user not found"}, 404
        first = (body.get("first_name") or "").strip()
        last = (body.get("last_name") or "").strip()
        display_name = (body.get("display_name") or "").strip()
        if not display_name:
            display_name = " ".join(filter(None, [first, last]))
        use_case = body.get("use_case")
        use_case = use_case.strip() if isinstance(use_case, str) else None
        step = body.get("onboarding_step")
        try:
            step = int(step) if step is not None else None
        except (TypeError, ValueError):
            step = None
        complete = body.get("onboarding_complete")
        if complete is not None:
            complete = bool(complete)
        # Legacy behaviour: a call carrying a display name (and nothing else
        # saying otherwise) completes onboarding.
        if complete is None and display_name:
            complete = True
        # Fall back to username so skipping before entering a name never 400s
        if complete and not (display_name or existing.get("display_name")):
            display_name = existing.get("username") or ""
        updated = _auth_mgr.update_profile(
            uid,
            display_name=display_name or None,
            use_case=use_case,
            onboarding_step=step,
            onboarding_complete=complete,
        )
        if updated is None:
            return {"error": "user not found"}, 404
        tokens = _auth_mgr.create_tokens(updated)
        return {"user": updated, **tokens}, 200

    @app.patch("/api/user/onboarding-step")
    def save_onboarding_step() -> tuple[dict, int]:
        """Save per-step onboarding progress and return fresh tokens."""
        user = getattr(request, "current_user", None)
        if user is None:
            return {"error": "not authenticated"}, 401
        if _auth_mgr is None:
            return {"error": "auth not configured"}, 500
        body = request.get_json(silent=True) or {}
        step = int(body.get("step", 0))
        first = (body.get("first_name") or "").strip()
        last = (body.get("last_name") or "").strip()
        display_name = " ".join(filter(None, [first, last])) or None
        use_case = (body.get("use_case") or "").strip() or None
        uid = user.get("sub") or user.get("id")
        updated = _auth_mgr.save_onboarding_step(uid, step, display_name, use_case)
        if updated is None:
            return {"error": "user not found"}, 404
        tokens = _auth_mgr.create_tokens(updated)
        return {"ok": True, "onboarding_step": updated.get("onboarding_step", step),
                "user": updated, **tokens}, 200

    @app.get("/api/auth/config")
    def auth_config() -> tuple[dict, int]:
        """Tell the frontend which login methods are available."""
        from jarvis.auth.microsoft_oidc import MicrosoftOIDC as _MSOIDC
        _ms = _MSOIDC()
        return {
            "auth_enabled": _auth_enabled,
            "google_enabled": bool(_google_client_id),
            "google_client_id": _google_client_id,
            "password_enabled": True,
            "microsoft_enabled": _ms.configured,
            "saml_enabled": bool(os.getenv("SAML_IDP_SSO_URL", "")),
            "tts_backend_enabled": bool(os.getenv("ELEVENLABS_API_KEY", "")),
        }, 200

    # ── SAML 2.0 SP routes ────────────────────────────────────────────────

    @app.get("/auth/saml/metadata")
    def saml_metadata():
        """SP metadata XML — register this URL in your IdP (Okta, Azure, etc.)."""
        try:
            from jarvis.auth.saml_provider import SAMLProvider as _SP
            xml = _SP().get_metadata(_backend_url)
            from flask import Response
            return Response(xml, mimetype="application/xml")
        except ImportError:
            return {"error": "python3-saml not installed"}, 501
        except Exception as exc:
            logger.exception("saml_metadata error: %s", exc)
            return {"error": str(exc)}, 500

    @app.get("/auth/saml/login")
    def saml_login():
        """Redirect browser to IdP SSO URL (SP-initiated login)."""
        try:
            from jarvis.auth.saml_provider import SAMLProvider as _SP
            relay = request.args.get("relay_state", "")
            redirect_url = _SP().build_login_redirect(_backend_url, relay_state=relay)
            from flask import redirect as _redirect
            return _redirect(redirect_url)
        except ImportError:
            return {"error": "python3-saml not installed"}, 501
        except RuntimeError as exc:
            return {"error": str(exc)}, 501
        except Exception as exc:
            logger.warning("saml_login unavailable: %s", exc)
            return {"error": "SAML SSO temporarily unavailable — check server logs"}, 503

    @app.post("/auth/saml/acs")
    def saml_acs():
        """Assertion Consumer Service — IdP POSTs the SAMLResponse here."""
        try:
            from jarvis.auth.saml_provider import SAMLProvider as _SP
            from urllib.parse import urlparse as _up
            parsed = _up(_backend_url)

            request_data = {
                "https": "on" if parsed.scheme == "https" else "off",
                "http_host": parsed.netloc,
                "server_port": str(parsed.port or (443 if parsed.scheme == "https" else 80)),
                "script_name": "/auth/saml/acs",
                "request_uri": "/auth/saml/acs",
                "get_data": {},
                "post_data": {
                    "SAMLResponse": request.form.get("SAMLResponse", ""),
                    "RelayState": request.form.get("RelayState", ""),
                },
            }
            attrs = _SP().process_response(_backend_url, request_data)
        except ImportError:
            return {"error": "python3-saml not installed"}, 501
        except ValueError as exc:
            return {"error": str(exc)}, 401
        except Exception as exc:
            logger.exception("saml_acs error: %s", exc)
            return {"error": str(exc)}, 500

        user = _auth_mgr.create_or_get_saml_user(
            email=attrs["email"],
            name=attrs["name"],
            name_id=attrs["name_id"],
            idp=attrs["idp_entity_id"],
        )
        tokens = _auth_mgr.create_tokens(user)
        # Redirect to frontend with tokens in query string
        # (SPA reads them via useEffect on /auth/callback)
        from flask import redirect as _redirect
        from urllib.parse import urlencode as _ue
        params = _ue({
            "access_token": tokens["access_token"],
            "refresh_token": tokens["refresh_token"],
        })
        return _redirect(f"{_frontend_url}/auth/callback?{params}")

    @app.post("/auth/saml/slo")
    def saml_slo():
        """Single Logout — IdP-initiated SLO (best-effort)."""
        refresh_token = request.form.get("refresh_token") or request.args.get("refresh_token", "")
        if refresh_token:
            _auth_mgr.revoke_refresh_token(refresh_token)
        from flask import redirect as _redirect
        return _redirect(f"{_frontend_url}?slo=1")

    # ── Microsoft OIDC routes ─────────────────────────────────────────────

    @app.get("/auth/microsoft/login")
    def microsoft_login():
        """Redirect to Microsoft authorization endpoint."""
        try:
            from jarvis.auth.microsoft_oidc import MicrosoftOIDC as _MSOIDC
            ms = _MSOIDC()
            if not ms.configured:
                return {"error": "Microsoft OIDC not configured"}, 501
            redirect_uri = f"{_backend_url}/auth/microsoft/callback"
            state = request.args.get("state", "")
            url = ms.get_login_url(redirect_uri=redirect_uri, state=state)
            from flask import redirect as _redirect
            return _redirect(url)
        except Exception as exc:
            logger.exception("microsoft_login error: %s", exc)
            return {"error": str(exc)}, 500

    @app.get("/auth/microsoft/callback")
    def microsoft_callback():
        """Exchange authorization code, create/find user, redirect to frontend."""
        code = request.args.get("code", "")
        error = request.args.get("error", "")
        if error or not code:
            desc = request.args.get("error_description", error or "no code")
            from flask import redirect as _redirect
            from urllib.parse import urlencode as _ue
            return _redirect(f"{_frontend_url}/login?error={_ue({'e': desc})}")
        try:
            from jarvis.auth.microsoft_oidc import MicrosoftOIDC as _MSOIDC
            ms = _MSOIDC()
            redirect_uri = f"{_backend_url}/auth/microsoft/callback"
            identity = ms.exchange_code(code=code, redirect_uri=redirect_uri)
        except Exception as exc:
            logger.exception("microsoft_callback error: %s", exc)
            from flask import redirect as _redirect
            return _redirect(f"{_frontend_url}/login?error=microsoft_failed")

        email = identity["email"]
        if _allowed_emails and email not in _allowed_emails:
            logger.warning("Microsoft login from non-allowed email: %s", email)
            from flask import redirect as _redirect
            return _redirect(f"{_frontend_url}/login?error=not_allowed")

        user = _auth_mgr.create_or_get_microsoft_user(
            email=email, name=identity["name"], microsoft_sub=identity["sub"]
        )
        tokens = _auth_mgr.create_tokens(user)
        from flask import redirect as _redirect
        from urllib.parse import urlencode as _ue
        params = _ue({
            "access_token": tokens["access_token"],
            "refresh_token": tokens["refresh_token"],
        })
        return _redirect(f"{_frontend_url}/auth/callback?{params}")

    # ── SCIM 2.0 endpoints ────────────────────────────────────────────────

    from jarvis.auth.scim_server import (
        check_scim_auth as _scim_auth,
        scim_error as _scim_err,
        SERVICE_PROVIDER_CONFIG as _SPC,
        RESOURCE_TYPES as _RTS,
        SCHEMA_USER as _SCHEMA_USER,
        parse_filter as _parse_filter,
        SCIM_SCHEMA_LIST,
    )

    @app.get("/scim/v2/ServiceProviderConfig")
    def scim_service_provider_config():
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        return _SPC, 200

    @app.get("/scim/v2/ResourceTypes")
    def scim_resource_types():
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        return _RTS, 200

    @app.get("/scim/v2/Schemas")
    def scim_schemas():
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        return _SCHEMA_USER, 200

    @app.get("/scim/v2/Users")
    def scim_list_users():
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        start_index = int(request.args.get("startIndex", 1))
        count = int(request.args.get("count", 100))
        filter_str = request.args.get("filter", "")
        f = _parse_filter(filter_str)
        attr, val = (list(f.items())[0] if f else ("", ""))
        resources, total = _auth_mgr.scim_list_users(start_index, count, attr, val)
        return {
            "schemas": [SCIM_SCHEMA_LIST],
            "totalResults": total,
            "startIndex": start_index,
            "itemsPerPage": len(resources),
            "Resources": resources,
        }, 200

    @app.post("/scim/v2/Users")
    def scim_create_user():
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        payload = request.get_json(silent=True) or {}
        try:
            user = _auth_mgr.scim_provision_user(payload)
        except ValueError as exc:
            return _scim_err(str(exc), 409, "uniqueness")
        return user, 201

    @app.get("/scim/v2/Users/<user_id>")
    def scim_get_user(user_id: str):
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        user = _auth_mgr.scim_get_user(user_id)
        if not user:
            return _scim_err("User not found", 404)
        return user, 200

    @app.put("/scim/v2/Users/<user_id>")
    def scim_replace_user(user_id: str):
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        payload = request.get_json(silent=True) or {}
        user = _auth_mgr.scim_replace_user(user_id, payload)
        if not user:
            return _scim_err("User not found", 404)
        return user, 200

    @app.patch("/scim/v2/Users/<user_id>")
    def scim_patch_user(user_id: str):
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        payload = request.get_json(silent=True) or {}
        operations = payload.get("Operations", [])
        user = _auth_mgr.scim_patch_user(user_id, operations)
        if not user:
            return _scim_err("User not found", 404)
        return user, 200

    @app.delete("/scim/v2/Users/<user_id>")
    def scim_delete_user(user_id: str):
        if not _scim_auth():
            return _scim_err("Unauthorized", 401)
        ok = _auth_mgr.scim_deprovision_user(user_id)
        if not ok:
            return _scim_err("User not found", 404)
        return "", 204

    @app.get("/api/permissions")
    def get_permissions() -> tuple[dict, int]:
        return {"permissions": permissions.to_api(user_id=_uid()), "ledger": permissions.ledger(user_id=_uid())}, 200

    @app.patch("/api/permissions")
    def update_permission() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        perm_id = (payload.get("id") or "").strip()
        granted = payload.get("granted")
        if not perm_id or granted is None:
            return {"error": "id and granted are required"}, 400
        try:
            perm = Permission(perm_id)
        except ValueError:
            return {"error": f"Unknown permission: {perm_id}"}, 400
        permissions.set(perm, bool(granted), user_id=_uid())
        return {"permissions": permissions.to_api(user_id=_uid())}, 200

    @app.post("/api/permissions/grant-all")
    def grant_all_permissions() -> tuple[dict, int]:
        permissions.grant_all(user_id=_uid())
        return {"permissions": permissions.to_api(user_id=_uid())}, 200

    @app.post("/api/permissions/revoke-all")
    def revoke_all_permissions() -> tuple[dict, int]:
        permissions.revoke_all(user_id=_uid())
        return {"permissions": permissions.to_api(user_id=_uid())}, 200

    @app.get("/api/health")
    def health() -> tuple[dict, int]:
        def _sub(name: str, ok: bool, detail: str) -> dict:
            return {"name": name, "status": "ok" if ok else "degraded", "detail": detail}

        subsystems: list[dict] = []
        try:
            _has_llm = bool(getattr(llm, "client", None))
            subsystems.append(_sub("llm", _has_llm, f"{llm.provider.name}:{llm.model}" if _has_llm else "no provider configured"))
        except Exception as exc:  # noqa: BLE001
            subsystems.append(_sub("llm", False, str(exc)[:80]))
        try:
            subsystems.append(_sub("memory", True, f"{memory.count()} interactions"))
        except Exception as exc:  # noqa: BLE001
            subsystems.append(_sub("memory", False, str(exc)[:80]))
        subsystems.append(_sub("semantic memory", bool(sem_memory.available),
                               "embeddings loaded" if sem_memory.available else "embedding model unavailable"))
        subsystems.append(_sub("face recognition", bool(_face_available),
                               "InsightFace available" if _face_available else "not installed"))
        subsystems.append(_sub("vision", bool(_scene_available and _vision_chain),
                               "vision provider ready" if (_scene_available and _vision_chain) else "no vision provider"))
        subsystems.append(_sub("google", _google_svc is not None,
                               "configured" if _google_svc else "GOOGLE_CLIENT_ID/SECRET not set"))
        subsystems.append(_sub("speech", bool(_speech_available),
                               "available" if _speech_available else "speech stack not installed"))
        subsystems.append(_sub("scheduler", bool(getattr(sched, "_running", False)),
                               "running" if getattr(sched, "_running", False) else "stopped"))
        try:
            subsystems.append(_sub("plugins", True, f"{len(plugins.list())} loaded"))
        except Exception as exc:  # noqa: BLE001
            subsystems.append(_sub("plugins", False, str(exc)[:80]))
        try:
            from importlib.metadata import version as _pkg_version
            _version = _pkg_version("jarvis")
        except Exception:
            _version = "0.2.0"
        return {
            "status": "ok",
            "interactions": memory.count(),
            "subsystems": subsystems,
            "storage": _storage,
            "version": _version,
            "uptime_seconds": int(time.time() - _app_started_at),
        }, 200

    _WEARABLE_SYSTEM_PROMPT_SUFFIX = (
        " Respond in 1-2 short sentences only. No markdown, no bullet points, no headers. "
        "Speak naturally as if talking out loud."
    )

    _LANGUAGE_NAMES: dict[str, str] = {
        "en": "English", "hi": "Hindi", "es": "Spanish", "fr": "French",
        "de": "German", "ja": "Japanese", "zh": "Chinese", "ar": "Arabic",
        "pt": "Portuguese", "ko": "Korean", "ru": "Russian", "it": "Italian",
    }

    def _language_suffix() -> str:
        lang = settings.get("preferred_language", "auto", user_id=_uid())
        if lang and lang != "auto" and lang in _LANGUAGE_NAMES:
            return f" Always respond in {_LANGUAGE_NAMES[lang]}, regardless of the language the user writes in."
        return ""

    def _google_status_context() -> str:
        """Tell the model whether *this* user's Google account is connected.

        Without this the model only learns it from tool results, and earlier
        turns saying "not connected" (from before the user linked Google) get
        repeated instead of calling the calendar/Gmail/Drive tools again.
        """
        uid = _uid()
        if not uid or _google_svc is None:
            return ""
        try:
            connected = _google_svc.token_store.has_tokens(uid)
        except Exception:
            return ""
        if connected:
            return (
                "\n\nGoogle Workspace is CONNECTED for this user (Gmail, Calendar, Drive, Contacts). "
                "Use the calendar, Gmail, Drive and contacts tools directly for those requests. "
                "If earlier messages in this conversation said Google was not connected, that is "
                "outdated: call the tool instead of repeating it, and only report a connection "
                "problem if the tool itself returns one."
            )
        return (
            "\n\nGoogle Workspace is NOT connected for this user. For calendar, email or Drive "
            "requests, tell them to connect it in Settings → Integrations."
        )

    def _user_context() -> str:
        return _user_context_base() + _google_status_context()

    def _user_context_base() -> str:
        """Return a system-prompt snippet with the user's display name and sender email."""
        sender_email: str = ""
        sender_name: str = ""
        uid = _uid()
        if uid and _google_svc:
            try:
                sender_email = _google_svc.token_store.get_connected_email(uid) or ""
                sender_name = _google_svc.token_store.get_connected_name(uid) or ""
                if not sender_email or not sender_name:
                    # Lazy-populate: fetch from Google userinfo and cache both
                    # email and display name without requiring a reconnect.
                    creds = _google_svc.token_store.get_credentials(uid, _google_client_id_oauth, _google_client_secret)
                    if creds:
                        import requests as _req_ctx
                        _r = _req_ctx.get(
                            "https://www.googleapis.com/oauth2/v3/userinfo",
                            headers={"Authorization": f"Bearer {creds.token}"},
                            timeout=3,
                        )
                        if _r.ok:
                            info = _r.json()
                            sender_email = info.get("email", "") or sender_email
                            # name → given+family → capitalised email prefix
                            _prefix = sender_email.split("@")[0].replace(".", " ").replace("_", " ")
                            # Strip trailing digits (e.g. "lavishamunot7" → "lavishamunot")
                            import re as _re
                            _prefix = _re.sub(r'\d+$', '', _prefix).strip().title()
                            sender_name = (
                                info.get("name")
                                or " ".join(filter(None, [info.get("given_name"), info.get("family_name")]))
                                or _prefix
                            )
                            if sender_email:
                                _google_svc.token_store.store_connected_email(uid, sender_email, sender_name or None)
            except Exception:
                pass

        # Use the connected Google account's display name for email signatures
        # when it differs from the SAKHA login account (e.g. shared/assistant setup).
        signature_name = sender_name or _user_display_name()
        if not signature_name:
            return ""

        parts = [f"\n\nThe user's name is {signature_name}. When composing emails or letters on their behalf, sign with their name."]
        if not sender_email:
            user = getattr(request, "current_user", {}) if _auth_enabled else {}
            sender_email = (user.get("email") or "").strip()
        if sender_email:
            parts.append(
                f" Emails are sent FROM {sender_email} — this is the SENDER address. "
                "NEVER use it as a recipient. "
                "If a calendar event lists this address as an attendee or organiser, skip it entirely. "
                "If after skipping it there are no other attendees, ask the user who to send the email to rather than guessing."
            )
        return "".join(parts)

    def _datetime_context(tz_name: str) -> str:
        """Return a system-prompt snippet with the user's current local time."""
        try:
            from zoneinfo import ZoneInfo
            from datetime import datetime
            tz = ZoneInfo(tz_name)
            now_local = datetime.now(tz)
            return (
                f"\n\nUser's current local time: {now_local.strftime('%A, %B %d %Y %H:%M')} "
                f"({tz_name}). "
                "When creating or updating calendar events, always express datetimes "
                f"in the user's timezone ({tz_name}). Never shift times to UTC."
            )
        except Exception:
            return ""

    _EXTRACT_PROMPT = (
        "You are a memory extraction agent for a personal AI assistant. "
        "Given the conversation exchange below, extract 0-2 key facts worth "
        "remembering long-term about this user (personal preferences, goals, "
        "important facts they shared, recurring patterns). Skip generic greetings, "
        "calendar queries, one-off questions, or anything already common knowledge. "
        "Return ONLY valid JSON — an array of objects with keys "
        "\"title\" (short label ≤40 chars), \"content\" (the fact), and "
        "\"category\" (one of: Personal, Work, Project, Health, System). "
        "If nothing is worth remembering, return [].\n\n"
        "User: {user_input}\nAssistant: {response}"
    )

    _PERSONALITY_PROMPTS: dict[str, str] = {
        "tactical": " Adopt a tactical briefing style: terse, mission-focused, lead with status and next action.",
        "formal": " Use a formal, professional tone. Avoid slang and contractions.",
        "concise": " Be as concise as possible. Prefer one or two short sentences unless detail is requested.",
    }

    def _personality_suffix(payload: dict) -> str:
        mode = str(payload.get("personality_mode") or payload.get("personality")
                   or settings.get("personality_mode", "", user_id=_uid()) or "").strip().lower()
        return _PERSONALITY_PROMPTS.get(mode, "")

    _FOCUS_PROMPTS: tuple[tuple[str, str], ...] = (
        ("productivity", " The user's primary focus is personal productivity and daily briefings: lead with schedule, priorities and next actions."),
        ("software", " The user's primary focus is software engineering and DevOps: favour technical depth, precise terminology and code or command examples."),
        ("research", " The user's primary focus is executive research and networking: favour sourced, structured summaries and relationship context."),
        ("smart home", " The user's primary focus is smart home and desktop automation: favour concrete actions and device or automation steps."),
    )

    def _focus_suffix() -> str:
        """Prompt hint derived from the onboarding 'primary focus' (users.use_case)."""
        user = getattr(request, "current_user", {}) if _auth_enabled else {}
        focus = str(user.get("use_case") or "").strip().lower()
        for key, hint in _FOCUS_PROMPTS:
            if focus and key in focus:
                return hint
        return ""

    def _attachments_context(payload: dict) -> str:
        """Best-effort description of image attachments ([{name, mime_type, data_url}])."""
        atts = payload.get("attachments")
        if not isinstance(atts, list) or not atts:
            return ""
        import base64 as _b64
        import tempfile as _tmp
        try:
            analyzer = scene_analyzer  # defined later in create_app
        except NameError:
            analyzer = None
        if analyzer is None:
            return ""
        parts: list[str] = []
        for att in atts[:3]:
            try:
                if not isinstance(att, dict):
                    continue
                mime = str(att.get("mime_type") or "")
                data_url = str(att.get("data_url") or "")
                if not mime.startswith("image/") or "," not in data_url:
                    continue
                raw = _b64.b64decode(data_url.split(",", 1)[1], validate=False)
                if not raw or len(raw) > 8 * 1024 * 1024:
                    continue
                suffix = "." + (mime.split("/", 1)[1].split("+")[0] or "png")
                with _tmp.NamedTemporaryFile(suffix=suffix, delete=False) as fh:
                    fh.write(raw)
                    tmp_path = fh.name
                try:
                    scene = analyzer.describe_scene(tmp_path)
                finally:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                desc = getattr(scene, "description", "") or ""
                if desc:
                    parts.append(f"[Attached image '{str(att.get('name') or 'image')[:60]}': {desc}]")
            except Exception:
                continue  # best effort
        return "\n".join(parts)

    def _auto_extract_memory(user_input: str, response: str, uid: str) -> None:
        """Background: ask LLM to extract memorable facts, save as notes."""
        try:
            import json as _json
            prompt = _EXTRACT_PROMPT.format(
                user_input=user_input[:500],
                response=response[:500],
            )
            raw = llm.query_llm(
                prompt,
                memory=[],
                system_prompt_override="Return only a JSON array. No markdown, no explanation.",
                record=False,  # must NOT pollute shared conversation_history
            )
            raw = raw.strip()
            if raw.startswith("```"):
                raw = raw.split("```")[1].lstrip("json").strip()
            facts = _json.loads(raw)
            if not isinstance(facts, list):
                return
            for fact in facts[:2]:
                if not isinstance(fact, dict) or not fact.get("content"):
                    continue
                notes.add(
                    content=fact.get("content", ""),
                    title=fact.get("title") or fact.get("content", "")[:40],
                    user_id=uid,
                    category=fact.get("category") or "Personal",
                    importance="Medium",
                    kind="memory",
                )
        except Exception:
            pass  # auto-extraction is best-effort

    def _maybe_extract_memory(user_input: str, response: str, uid: str) -> None:
        """Spawn a daemon thread for auto-extraction so it never blocks the reply."""
        import threading
        t = threading.Thread(
            target=_auto_extract_memory,
            args=(user_input, response, uid),
            daemon=True,
        )
        t.start()

    def _regex_handles(intent: dict) -> bool:
        """True when the regex parser's intent should run directly, skipping the LLM.

        Plain "search for X" is excluded: that handler only opens a Google tab on the
        machine running the backend (nothing for a hosted user), while the model can
        answer with real results via search_web or hand the job to a background task.
        """
        return bool(intent.get("action_required")) and intent.get("type") != "search"

    @app.post("/api/chat")
    def chat() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        user_input = (payload.get("message") or "").strip()
        if not user_input:
            return {"error": "message field is required"}, 400

        wearable_mode = bool(payload.get("wearable_mode", False))
        _tz_name = (payload.get("timezone") or "UTC").strip()
        lang_suffix = _language_suffix()
        base = _prompt_with_capabilities() + lang_suffix + _personality_suffix(payload) + _datetime_context(_tz_name) + _user_context() + _focus_suffix()
        sys_override = (base + _WEARABLE_SYSTEM_PROMPT_SUFFIX) if wearable_mode else (base or None)

        intent = parser.parse_intent(user_input)
        uid = _uid()
        intent["_user_id"] = uid
        ctx = _build_context(memory, user_id=uid)
        tool_used: str | None = None

        if _regex_handles(intent):
            # Regex matched confidently — dispatch directly, no LLM needed
            response = actions.execute_action(intent)
        else:
            plugin_response = plugins.dispatch(user_input, user_id=uid)
            if plugin_response is not None:
                response = plugin_response
            else:
                # Let the LLM decide: answer directly or call a tool
                text, tool_name, tool_args = llm.query_with_tools(
                    user_input, tools=TOOLS, memory=ctx,
                    system_prompt_override=sys_override,
                )
                if tool_name:
                    def _exec_tool_chat(t_name: str, t_args: dict) -> str:
                        # No confirm UI on this endpoint: sensitive tools are refused.
                        return _run_chat_tool(t_name, t_args, uid)

                    response, last_tool = llm.run_tool_loop(
                        user_input, tools=TOOLS, execute_tool=_exec_tool_chat,
                        memory=ctx, system_prompt_override=sys_override,
                        first_tool_name=tool_name, first_tool_args=tool_args or {},
                    )
                    tool_used = last_tool or tool_name
                    tool_intent = tool_call_to_intent(tool_used, {})
                    tool_intent["_user_id"] = uid
                    intent = {**intent, "type": tool_intent.get("type", intent.get("type"))}
                else:
                    response = text or ""

        interaction_id = memory.store_interaction(
            user_input=user_input,
            response=response,
            intent_type=intent.get("type"),
            user_id=uid,
        )
        sem_memory.index_interaction(interaction_id, user_input, user_id=uid)
        result: dict = {
            "id": interaction_id,
            "response": response,
            "intent": intent.get("type"),
        }
        if tool_used:
            result["tool_used"] = tool_used
        bg_task_id = getattr(g, "background_task_id", None)
        if bg_task_id:
            result["background_task_id"] = bg_task_id
        return result, 200

    _VOICE_SYSTEM_PROMPT = (
        "You are Sakha, a voice assistant. "
        "Reply in 1-2 short sentences only — no lists, no markdown, no filler. "
        "Be direct and natural, as if speaking aloud. "
        "When you can act using a tool, do so immediately — do not narrate the action. "
        "You have every tool the chat has. For research or anything slow, start a background task "
        "and say it has started; the full result is saved to the user's chat history and Agent Tasks page, "
        "so do not read long results aloud."
    )

    _WEARABLE_SYSTEM_PROMPT_SUFFIX = (
        " Respond in 1-2 short sentences only. No markdown, no bullet points, no headers. "
        "Speak naturally as if talking out loud."
    )

    _VOICE_CONFIRM_TTL = 60  # seconds a spoken yes/no stays valid
    _voice_pending: dict[str, dict] = {}

    @app.post("/api/voice-chat")
    def voice_chat() -> tuple[dict, int]:
        """Voice mode endpoint — runs full tool-calling loop so commands like
        'set volume to 50' or 'what's the brightness' actually execute,
        then wraps the result in a short spoken reply."""
        payload = request.get_json(silent=True) or {}
        user_input = (payload.get("message") or "").strip()
        if not user_input:
            return {"error": "message field is required"}, 400

        wearable_mode = bool(payload.get("wearable_mode", False))
        voice_sys = _VOICE_SYSTEM_PROMPT + (_WEARABLE_SYSTEM_PROMPT_SUFFIX if wearable_mode else "")

        uid = _uid()
        ctx = _build_context(memory, user_id=uid)
        tool_used: str | None = None

        def _voice_reply(spoken: str, intent_type: str = "voice", **extra) -> tuple[dict, int]:
            iid = memory.store_interaction(
                user_input=user_input, response=spoken, intent_type=intent_type, user_id=uid,
            )
            sem_memory.index_interaction(iid, user_input, user_id=uid)
            return {"id": iid, "response": spoken, **extra}, 200

        # A sensitive action asked for earlier is waiting for a spoken yes/no. The pending
        # entry is consumed by whatever is said next, so consent never lingers.
        pend_key = uid or "_local"
        pend = _voice_pending.pop(pend_key, None)
        if pend and time.time() - pend["created"] <= _VOICE_CONFIRM_TTL:
            verdict = spoken_verdict(user_input)
            if verdict == "no":
                return _voice_reply("Okay, I've cancelled that.")
            if verdict == "yes":
                def _exec_approved(t_name: str, t_args: dict) -> str:
                    ok = t_name == pend["tool_name"] and t_args == pend["tool_args"]
                    return _run_chat_tool(t_name, t_args, uid, confirmed=ok)

                spoken, last = llm.run_tool_loop(
                    pend["user_input"], tools=TOOLS, execute_tool=_exec_approved,
                    memory=pend["ctx"], system_prompt_override=voice_sys,
                    max_tokens_override=60 if wearable_mode else 80, max_steps=3,
                    first_tool_name=pend["tool_name"], first_tool_args=pend["tool_args"],
                )
                return _voice_reply(spoken, tool_used=last or pend["tool_name"])
            # Neither yes nor no: treat it as a fresh request below (the pending action is dropped).

        text, tool_name, tool_args = llm.query_with_tools(
            user_input,
            tools=TOOLS,
            memory=ctx,
            system_prompt_override=voice_sys,
            max_tokens_override=80 if wearable_mode else 120,
        )

        if tool_name in _CONFIRM_TOOLS:
            # Ask out loud; the next utterance is the answer (see the pending block above).
            _voice_pending[pend_key] = {
                "created": time.time(), "tool_name": tool_name, "tool_args": tool_args or {},
                "user_input": user_input, "ctx": ctx,
            }
            ask = f"{_describe_tool_action(tool_name, tool_args or {})}. Say yes to confirm, or no to cancel."
            return _voice_reply(ask, awaiting_confirmation=True, tool_used=tool_name)

        if tool_name:
            def _exec_tool_voice(t_name: str, t_args: dict) -> str:
                # Anything sensitive that gets this far was not confirmed aloud: refused.
                return _run_chat_tool(t_name, t_args, uid)

            response, last_tool = llm.run_tool_loop(
                user_input,
                tools=TOOLS,
                execute_tool=_exec_tool_voice,
                memory=ctx,
                system_prompt_override=voice_sys,
                max_tokens_override=60 if wearable_mode else 80,
                max_steps=3,
                first_tool_name=tool_name,
                first_tool_args=tool_args or {},
            )
            tool_used = last_tool or tool_name
        else:
            response = text or ""

        interaction_id = memory.store_interaction(
            user_input=user_input,
            response=response,
            intent_type="voice",
            user_id=uid,
        )
        bg_task_id = getattr(g, "background_task_id", None)
        if bg_task_id:
            # A new interaction is its own conversation; the finished result is posted there.
            task_mgr.attach_conversation(bg_task_id, interaction_id)
        sem_memory.index_interaction(interaction_id, user_input, user_id=uid)
        result: dict = {"id": interaction_id, "response": response}
        if tool_used:
            result["tool_used"] = tool_used
        return result, 200

    @app.post("/api/tts")
    def tts():
        """Text-to-speech. Tries ElevenLabs, falls back to macOS say."""
        import subprocess, tempfile, platform
        from flask import Response as FlaskResponse
        payload = request.get_json(silent=True) or {}
        text = (payload.get("text") or "").strip()
        if not text:
            return {"error": "text is required"}, 400

        # ── ElevenLabs (primary, with voice fallback) ────────────────────────
        api_key = os.getenv("ELEVENLABS_API_KEY")
        # Support two voice IDs: primary and fallback (e.g. if one hits quota)
        voice_ids = [v.strip() for v in [
            os.getenv("ELEVENLABS_VOICE_ID", "21m00Tcm4TlvDq8ikWAM"),
            os.getenv("ELEVENLABS_VOICE_ID_2", "yhf80q1381zd2JJQ4tM7"),
        ] if v.strip()]
        # Per-user voice choice (Settings -> Voice): "Atlas (Natural)" -> env ELEVENLABS_VOICE_ATLAS.
        _pick = (payload.get("voice") or "").strip().split(" ")[0].upper()
        if _pick and _pick != "BROWSER":
            _picked = (os.getenv(f"ELEVENLABS_VOICE_{_pick}") or "").strip()
            if _picked:
                voice_ids = [_picked] + [v for v in voice_ids if v != _picked]
        if api_key:
            from elevenlabs.client import ElevenLabs as _EL
            client = _EL(api_key=api_key)
            for voice_id in voice_ids:
                try:
                    chunks = client.text_to_speech.convert(
                        voice_id=voice_id,
                        text=text,
                        model_id="eleven_multilingual_v2",
                        output_format="mp3_44100_128",
                    )
                    audio_bytes = b"".join(chunks)
                    return FlaskResponse(audio_bytes, mimetype="audio/mpeg")
                except Exception as exc:
                    logger.warning("ElevenLabs voice %s failed, trying next: %s", voice_id, exc)
            logger.warning("All ElevenLabs voices exhausted, falling back to local TTS")

        # ── macOS say (local dev fallback) ────────────────────────────────────
        # `say` outputs AIFF-C which Chrome's decodeAudioData() cannot decode.
        # Use afconvert to produce a standard PCM WAV that all browsers support.
        if platform.system() == "Darwin":
            tmp_aiff = tmp_wav = None
            try:
                with tempfile.NamedTemporaryFile(suffix=".aiff", delete=False) as f:
                    tmp_aiff = f.name
                tmp_wav = tmp_aiff.replace(".aiff", ".wav")
                word_count = len(text.split())
                timeout_s = max(15, word_count * 2)
                subprocess.run(
                    ["say", "-v", "Daniel", "-o", tmp_aiff, text],
                    timeout=timeout_s, check=True, capture_output=True,
                )
                subprocess.run(
                    ["afconvert", "-f", "WAVE", "-d", "LEI16@22050", tmp_aiff, tmp_wav],
                    timeout=10, check=True, capture_output=True,
                )
                with open(tmp_wav, "rb") as f:
                    audio_bytes = f.read()
                return FlaskResponse(audio_bytes, mimetype="audio/wav")
            except Exception as exc:
                logger.error("macOS say TTS failed: %s", exc)
            finally:
                for p in (tmp_aiff, tmp_wav):
                    if p:
                        try:
                            os.unlink(p)
                        except OSError:
                            pass

        return {"error": "TTS unavailable"}, 503

    @app.post("/api/agent")
    def agent_run() -> tuple[dict, int]:
        """Multi-step agent endpoint.

        Body: { "goal": str, "max_steps": int (optional, default 8) }
        Returns the final answer plus a trace of every tool call made.
        """
        payload = request.get_json(silent=True) or {}
        goal = (payload.get("goal") or payload.get("message") or "").strip()
        if not goal:
            return {"error": "goal field is required"}, 400
        max_steps = int(payload.get("max_steps", 8))
        agent.max_steps = min(max(1, max_steps), 15)

        uid = _uid()
        ctx = _build_context(memory, user_id=uid)
        result = agent.run(goal, memory_context=ctx, user_id=_uid())

        interaction_id = memory.store_interaction(
            user_input=goal,
            response=result.final_answer,
            intent_type="agent",
            metadata={"steps": len(result.steps), "stopped_early": result.stopped_early},
            user_id=uid,
        )
        sem_memory.index_interaction(interaction_id, goal, user_id=uid)

        return {
            "id": interaction_id,
            "response": result.final_answer,
            "intent": "agent",
            **result.to_dict(),
        }, 200

    # ── background tasks ──────────────────────────────────────────────

    @app.post("/api/tasks")
    def submit_task() -> tuple[dict, int]:
        """Submit a goal to run as a background agent task.

        Body: { "goal": str, "max_steps": int (optional, default 8) }
        Returns immediately with a task_id to poll.
        """
        payload = request.get_json(silent=True) or {}
        goal = (payload.get("goal") or payload.get("message") or "").strip()
        if not goal:
            return {"error": "goal is required"}, 400
        max_steps = min(max(1, int(payload.get("max_steps", 8))), 15)
        task_id = task_mgr.submit(goal, max_steps=max_steps, user_id=_uid())
        return {"task_id": task_id, "status": "pending", "goal": goal}, 202

    @app.get("/api/tasks")
    def list_tasks() -> tuple[dict, int]:
        return {"tasks": task_mgr.list_all(user_id=_uid())}, 200

    @app.get("/api/tasks/<task_id>")
    def get_task(task_id: str) -> tuple[dict, int]:
        task = task_mgr.get(task_id, user_id=_uid())
        if task is None:
            return {"error": "task not found"}, 404
        return task.to_dict(), 200

    @app.delete("/api/tasks/<task_id>")
    def delete_task(task_id: str) -> tuple[dict, int]:
        if task_mgr.delete(task_id, user_id=_uid()):
            return {"deleted": True, "task_id": task_id}, 200
        return {"error": "task not found"}, 404

    @app.patch("/api/tasks/<task_id>")
    def rename_task(task_id: str) -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        label = (payload.get("label") or "").strip()
        if not label:
            return {"error": "label is required"}, 400
        task = task_mgr.get(task_id, user_id=_uid())
        if task is None:
            return {"error": "task not found"}, 404
        task.label = label
        return task.to_dict(), 200

    # Tools that require user confirmation before executing
    _CONFIRM_TOOLS: set[str] = set(SENSITIVE_TOOLS) | {COMPUTER_TASK_TOOL}

    def _run_chat_tool(t_name: str, t_args: dict, uid, *, confirmed: bool = False) -> str:
        """Single place chat turns execute a tool.

        Tools in ``_CONFIRM_TOOLS`` only run when ``confirmed`` (the user approved that exact
        call through /api/chat/confirm-tool). Everywhere else - later calls inside a tool loop,
        /api/chat, voice - they are refused, and the model is told to relay that.
        """
        if t_name in _CONFIRM_TOOLS and not confirmed:
            logger.warning("Refused unconfirmed sensitive tool call: %s", t_name)
            return (
                f"The action '{t_name}' needs the user's explicit confirmation in the app and "
                "was NOT performed. Tell the user it was not done and to ask for it again in "
                "the main chat so they can confirm it."
            )
        t_intent = tool_call_to_intent(t_name, t_args)
        t_intent["_user_id"] = uid
        if t_name in _CONFIRM_TOOLS:
            t_intent["_confirmed"] = True
        return actions.execute_action(t_intent)

    # Deferred tool actions waiting for user confirmation {action_id -> payload}
    _pending_tool_actions: dict = {}
    _PENDING_TTL_SECONDS = 600
    _PENDING_MAX = 200

    def _purge_pending_actions() -> None:
        now = time.time()
        for _k in [k for k, v in _pending_tool_actions.items()
                   if now - v.get("created", now) > _PENDING_TTL_SECONDS]:
            _pending_tool_actions.pop(_k, None)
        while len(_pending_tool_actions) > _PENDING_MAX:
            _pending_tool_actions.pop(next(iter(_pending_tool_actions)), None)

    def _describe_tool_action(tool_name: str, args: dict) -> str:
        if tool_name == "gmail_send":
            return f"Send email to {args.get('to', '?')} — Subject: {args.get('subject', '(no subject)')}"
        if tool_name == "send_sms":
            return f"Send SMS to {args.get('to', '?')}: {str(args.get('body', ''))[:80]}"
        if tool_name == "send_whatsapp":
            return f"Send WhatsApp to {args.get('to', '?')}: {str(args.get('body', ''))[:80]}"
        if tool_name == "os_control":
            target = args.get("path") or args.get("target") or "?"
            return f"OS action: {args.get('action', '?')} on {target}"
        if tool_name == COMPUTER_TASK_TOOL:
            return f"Take control of the computer to: {str(args.get('goal', '?'))[:160]}"
        return f"Execute: {tool_name}"

    def _fake_stream_text(text: str):
        """Yield SSE token events word-by-word for a pre-computed text response."""
        import json as _json
        words = text.split(" ")
        for i, word in enumerate(words):
            token = word if i == len(words) - 1 else word + " "
            yield f"data: {_json.dumps({'token': token})}\n\n"

    @app.post("/api/chat/stream")
    def chat_stream():
        from flask import Response, stream_with_context
        import json as _json
        import uuid as _uuid

        payload = request.get_json(silent=True) or {}
        user_input = (payload.get("message") or "").strip()
        if not user_input:
            return {"error": "message field is required"}, 400

        intent = parser.parse_intent(user_input)
        uid = _uid()
        intent["_user_id"] = uid
        _req_conv_id = (payload.get("conversation_id") or "").strip() or None

        # Action-engine / plugin intents return instantly — no streaming needed.
        # Wrap as a single SSE event so the frontend can use one code path.
        if _regex_handles(intent):
            response_text = actions.execute_action(intent)
        else:
            plugin_response = plugins.dispatch(user_input, user_id=uid)
            if plugin_response is not None:
                response_text = plugin_response
            else:
                response_text = None

        if response_text is not None:
            interaction_id, conv_id = memory.store_interaction_conv(
                user_input=user_input,
                response=response_text,
                intent_type=intent.get("type"),
                user_id=uid,
                conversation_id=_req_conv_id,
            )
            sem_memory.index_interaction(interaction_id, user_input, user_id=uid)

            def _single():
                yield f"data: {_json.dumps({'token': response_text})}\n\n"
                yield f"data: {_json.dumps({'done': True, 'intent': intent.get('type'), 'id': interaction_id, 'conversation_id': conv_id})}\n\n"

            return Response(
                stream_with_context(_single()),
                mimetype="text/event-stream",
                headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
            )

        # LLM path: check for tool calls first, then stream response
        ctx = _build_context(memory, user_id=uid)
        _tz_name = (payload.get("timezone") or "UTC").strip()
        stream_sys = (_prompt_with_capabilities() + _language_suffix() + _personality_suffix(payload)
                      + _datetime_context(_tz_name) + _user_context() + _focus_suffix())
        if bool(payload.get("wearable_mode", False)):
            stream_sys += _WEARABLE_SYSTEM_PROMPT_SUFFIX
        stream_sys = stream_sys or None
        _att_ctx = _attachments_context(payload)
        llm_input = f"{user_input}\n\n{_att_ctx}" if _att_ctx else user_input

        text, tool_name, tool_args = llm.query_with_tools(
            llm_input, tools=TOOLS, memory=ctx, system_prompt_override=stream_sys,
        )

        if tool_name:
            tool_intent = tool_call_to_intent(tool_name, tool_args or {})
            tool_intent["_user_id"] = uid

            if tool_name in _CONFIRM_TOOLS:
                # Needs confirmation — park the action and ask the user
                action_id = str(_uuid.uuid4())
                _purge_pending_actions()
                _pending_tool_actions[action_id] = {
                    "created": time.time(),
                    "user_input": user_input,
                    "tool_name": tool_name,
                    "tool_args": tool_args or {},
                    "tool_intent": tool_intent,
                    "uid": uid,
                    "intent": intent,
                    "ctx": ctx,
                    "stream_sys": stream_sys,
                    "llm_input": llm_input,
                }
                placeholder = "I need your confirmation before proceeding."
                description = _describe_tool_action(tool_name, tool_args or {})
                interaction_id, conv_id = memory.store_interaction_conv(
                    user_input=user_input,
                    response=placeholder,
                    intent_type=intent.get("type"),
                    user_id=uid,
                    conversation_id=_req_conv_id,
                )
                sem_memory.index_interaction(interaction_id, user_input, user_id=uid)

                def _confirm_stream():
                    yield f"data: {_json.dumps({'confirm': True, 'action_id': action_id, 'tool': tool_name, 'description': description})}\n\n"
                    yield f"data: {_json.dumps({'token': placeholder})}\n\n"
                    yield f"data: {_json.dumps({'done': True, 'id': interaction_id, 'intent': intent.get('type'), 'conversation_id': conv_id})}\n\n"

                return Response(
                    stream_with_context(_confirm_stream()),
                    mimetype="text/event-stream",
                    headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
                )

            # Non-sensitive tool: run multi-step tool loop then stream the reply
            def _execute_tool(t_name: str, t_args: dict) -> str:
                # The model's first sensitive call was already parked for confirmation above;
                # any later one inside this loop must not run unconfirmed.
                return _run_chat_tool(t_name, t_args, uid)

            response_text, last_tool = llm.run_tool_loop(
                llm_input,
                tools=TOOLS,
                execute_tool=_execute_tool,
                memory=ctx,
                system_prompt_override=stream_sys,
                first_tool_name=tool_name,
                first_tool_args=tool_args or {},
            )
            tool_name = last_tool or tool_name
            interaction_id, conv_id = memory.store_interaction_conv(
                user_input=user_input,
                response=response_text,
                intent_type=intent.get("type"),
                user_id=uid,
                conversation_id=_req_conv_id,
            )
            sem_memory.index_interaction(interaction_id, user_input, user_id=uid)
            _maybe_extract_memory(user_input, response_text, uid)
            # A task started from this turn posts its result back into this conversation.
            bg_task_id = getattr(g, "background_task_id", None)
            if bg_task_id:
                task_mgr.attach_conversation(bg_task_id, conv_id)

            def _tool_stream():
                yield from _fake_stream_text(response_text)
                done_event = {'done': True, 'id': interaction_id, 'intent': intent.get('type'), 'tool_used': tool_name, 'conversation_id': conv_id}
                if bg_task_id:
                    done_event['background_task_id'] = bg_task_id
                yield f"data: {_json.dumps(done_event)}\n\n"

            return Response(
                stream_with_context(_tool_stream()),
                mimetype="text/event-stream",
                headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
            )

        # Direct LLM answer — stream it via stream_llm for real token-by-token output
        def _stream():
            full: list[str] = []
            for token in llm.stream_llm(llm_input, memory=ctx, system_prompt_override=stream_sys):
                full.append(token)
                yield f"data: {_json.dumps({'token': token})}\n\n"
            full_text = "".join(full)
            _iid, _cid = memory.store_interaction_conv(
                user_input=user_input,
                response=full_text,
                intent_type=intent.get("type"),
                user_id=uid,
                conversation_id=_req_conv_id,
            )
            sem_memory.index_interaction(_iid, user_input, user_id=uid)
            _maybe_extract_memory(user_input, full_text, uid)
            yield f"data: {_json.dumps({'done': True, 'intent': intent.get('type'), 'id': _iid, 'conversation_id': _cid})}\n\n"

        return Response(
            stream_with_context(_stream()),
            mimetype="text/event-stream",
            headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
        )

    @app.post("/api/chat/confirm-tool")
    def confirm_tool():
        """Execute or cancel a deferred tool action after user confirmation."""
        payload = request.get_json(silent=True) or {}
        action_id = (payload.get("action_id") or "").strip()
        confirmed = bool(payload.get("confirmed"))
        if not action_id:
            return {"error": "action_id is required"}, 400
        _purge_pending_actions()
        pending = _pending_tool_actions.get(action_id)
        if pending is not None and _auth_enabled and pending.get("uid") != _uid():
            pending = None
        elif pending is not None:
            _pending_tool_actions.pop(action_id, None)
        if not pending:
            return {"error": "Action not found or already resolved."}, 404
        if not confirmed:
            return {"response": "Action cancelled.", "tool_used": None}, 200
        def _exec_confirm(t_name: str, t_args: dict) -> str:
            # Only the exact call the user approved counts as confirmed.
            approved = t_name == pending["tool_name"] and t_args == pending["tool_args"]
            return _run_chat_tool(t_name, t_args, pending["uid"], confirmed=approved)

        response_text, last_tool = llm.run_tool_loop(
            pending.get("llm_input") or pending["user_input"],
            tools=TOOLS,
            execute_tool=_exec_confirm,
            memory=pending["ctx"],
            system_prompt_override=pending["stream_sys"],
            first_tool_name=pending["tool_name"],
            first_tool_args=pending["tool_args"],
        )
        memory.store_interaction(
            user_input=pending["user_input"],
            response=response_text,
            intent_type=pending["intent"].get("type"),
            user_id=pending["uid"],
        )
        return {"response": response_text, "tool_used": last_tool or pending["tool_name"]}, 200

    @app.get("/api/history")
    def history() -> tuple[dict, int]:
        try:
            limit = int(request.args.get("limit", 20))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        return {"interactions": memory.recent(limit=min(limit, 200), user_id=_uid())}, 200

    @app.delete("/api/history/<interaction_id>")
    def delete_history(interaction_id: str) -> tuple[dict, int]:
        count = memory.delete_conversation(interaction_id, user_id=_uid())
        if not count:
            return {"error": "Not found"}, 404
        return {"ok": True, "deleted": count}, 200

    @app.get("/api/search")
    def search() -> tuple[dict, int]:
        query = (request.args.get("q") or "").strip()
        if not query:
            return {"error": "q is required"}, 400
        # Try semantic search first; fall back to substring if unavailable
        uid = _uid()
        if sem_memory.available:
            results = sem_memory.search(query, limit=20, user_id=uid)
            if results:
                return {"results": results, "mode": "semantic"}, 200
        return {"results": memory.search(query, limit=20, user_id=uid), "mode": "substring"}, 200

    @app.post("/api/research/person")
    def research_person_endpoint() -> tuple[dict, int]:
        """Aggregate public web information about a person.

        Body: { "name": str, "company": str (opt), "role": str (opt) }
        """
        from jarvis.services.people_research import research_person as _rp
        payload = request.get_json(silent=True) or {}
        name = (payload.get("name") or "").strip()
        if not name:
            return {"error": "name is required"}, 400
        profile = _rp(
            name=name,
            company=(payload.get("company") or ""),
            role=(payload.get("role") or ""),
            llm=llm,
        )
        return {"profile": profile.to_dict()}, 200

    @app.post("/api/research/company")
    def research_company_endpoint() -> tuple[dict, int]:
        """Aggregate public web information about a company.

        Body: { "name": str }
        """
        from jarvis.services.people_research import research_company as _rc
        payload = request.get_json(silent=True) or {}
        name = (payload.get("name") or "").strip()
        if not name:
            return {"error": "name is required"}, 400
        profile = _rc(name=name, llm=llm)
        return {"profile": profile.to_dict()}, 200

    @app.get("/api/search/web")
    def web_search_endpoint() -> tuple[dict, int]:
        """Live web search — returns raw results + optional LLM summary."""
        from jarvis.services.web_search import search, search_and_summarize
        query = (request.args.get("q") or "").strip()
        if not query:
            return {"error": "q is required"}, 400
        try:
            limit = int(request.args.get("limit", 5))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        summarize = request.args.get("summarize", "true").lower() != "false"
        results = search(query, limit=min(limit, 10))
        summary = search_and_summarize(query, llm=llm, limit=limit) if summarize else None
        return {"query": query, "results": results, "summary": summary}, 200

    @app.post("/api/research")
    def research_endpoint() -> tuple[dict, int]:
        """People / company / topic research pipeline.

        Body: { "subject": str, "kind": "person"|"company"|"topic",
                "company": str (optional hint for person), "role": str (optional) }
        """
        from jarvis.services.research import ResearchPipeline
        payload = request.get_json(silent=True) or {}
        subject = (payload.get("subject") or payload.get("name") or "").strip()
        if not subject:
            return {"error": "subject is required"}, 400
        kind = (payload.get("kind") or "person").lower()
        pipeline = ResearchPipeline(llm=llm)

        if kind == "company":
            profile = pipeline.research_company(subject)
        elif kind == "topic":
            profile = pipeline.research_topic(subject)
        else:
            hints = {}
            if payload.get("company"):
                hints["company"] = payload["company"]
            profile = pipeline.research_person(subject, hints=hints)

        return profile.to_dict(), 200

    @app.get("/api/search/semantic")
    def semantic_search() -> tuple[dict, int]:
        """Semantic search over memory. Degrades to substring search over notes/memories
        when the embedding model is unavailable."""
        query = (request.args.get("q") or "").strip()
        if not query:
            return {"error": "q is required"}, 400
        try:
            limit = int(request.args.get("limit", 10))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        limit = min(limit, 50)
        uid = _uid()
        results: list[dict] = []
        mode = "semantic"
        if sem_memory.available:
            for row in sem_memory.search(query, limit=limit, user_id=uid):
                text = row.get("user_input") or ""
                results.append({
                    **row,
                    "title": text[:60],
                    "content": row.get("response") or text,
                    "category": row.get("intent_type") or "conversation",
                    "importance": "Medium",
                    "score": row.get("similarity", 0.0),
                })
        else:
            mode = "fallback"
            q = query.lower()
            for n in notes.list(user_id=uid):
                hay = f"{n.get('title') or ''} {n.get('content') or ''}".lower()
                if q in hay:
                    results.append({
                        "id": n["id"],
                        "title": n.get("title") or (n.get("content") or "")[:40],
                        "content": n.get("content") or "",
                        "category": n.get("category") or "Personal",
                        "importance": n.get("importance") or "Medium",
                        "score": 0.5,
                    })
                if len(results) >= limit:
                    break
        summary = f"{len(results)} result{'s' if len(results) != 1 else ''} for '{query}'." if results else ""
        return {"results": results, "mode": mode, "summary": summary}, 200

    @app.get("/api/plugins")
    def list_plugins() -> tuple[dict, int]:
        return {"plugins": plugins.list()}, 200

    @app.post("/api/plugins/<name>/toggle")
    def toggle_plugin(name: str) -> tuple[dict, int]:
        denied = _admin_only()
        if denied:
            return denied
        payload = request.get_json(silent=True) or {}
        enabled = bool(payload.get("enabled", True))
        if not plugins.set_enabled(name, enabled):
            return {"error": f"plugin {name!r} not found"}, 404
        return {"name": name, "enabled": enabled}, 200

    @app.post("/api/plugins/install")
    def install_plugin() -> tuple[dict, int]:
        denied = _admin_only()
        if denied:
            return denied
        """Upload a .py file and hot-load it as a new plugin."""
        file = request.files.get("file")
        if file is None or not file.filename:
            return {"error": "file is required"}, 400
        filename = Path(file.filename).name
        if not filename.endswith(".py"):
            return {"error": "only .py files are accepted"}, 400
        plugins_dir = plugins.plugins_dir
        plugins_dir.mkdir(parents=True, exist_ok=True)
        dest = plugins_dir / filename
        file.save(str(dest))
        before = set(plugins.plugins)
        plugins._load_file(dest)
        new_names = list(set(plugins.plugins) - before)
        return {"installed": new_names, "plugins": plugins.list(),
                "message": f"Installed {', '.join(new_names)}" if new_names else f"Loaded {filename}; no new plugins registered"}, 201

    @app.delete("/api/plugins/<name>")
    def delete_plugin(name: str) -> tuple[dict, int]:
        """Unload and delete a plugin's source file."""
        denied = _admin_only()
        if denied:
            return denied
        plugin = plugins.get(name)
        if plugin is None:
            return {"error": f"plugin {name!r} not found"}, 404
        # Find the file by inspecting the module path
        import inspect as _inspect
        try:
            src_file = Path(_inspect.getfile(type(plugin)))
        except (TypeError, OSError):
            return {"error": "cannot determine source file for built-in plugin"}, 400
        plugins.plugins.pop(name, None)
        plugins._enabled.pop(name, None)
        plugins._save_state()
        try:
            src_file.unlink(missing_ok=True)
        except OSError as exc:
            return {"error": str(exc)}, 500
        return {"deleted": name, "plugins": plugins.list()}, 200

    @app.post("/api/plugins/reload")
    def reload_plugins() -> tuple[dict, int]:
        """Re-scan the plugins directory and hot-load any new files."""
        denied = _admin_only()
        if denied:
            return denied
        plugins.discover()
        _pl = plugins.list()
        return {"plugins": _pl, "count": len(_pl)}, 200

    @app.get("/api/plugins/template")
    def plugin_template() -> tuple[dict, int]:
        """Return the example plugin template source."""
        template_path = Path(__file__).parent.parent.parent.parent / "plugins" / "example_template.py"
        if template_path.exists():
            return {"template": template_path.read_text(encoding="utf-8")}, 200
        # Inline fallback
        return {"template": '''from jarvis.plugins import BasePlugin, PluginManifest

class MyPlugin(BasePlugin):
    def get_manifest(self) -> PluginManifest:
        return PluginManifest(
            name="my_plugin",
            version="0.1.0",
            description="Describe what this plugin does.",
            author="your-name",
            keywords=["trigger", "word"],
            priority=100,
        )

    def run(self, query: str, **kwargs) -> str:
        return f"My plugin handled: {query}"
'''}, 200

    @app.post("/api/face/identify")
    def identify_face() -> tuple[dict, int]:
        """Match an uploaded image against the known-faces DB."""
        if _face_engine() is None:
            return {"success": False, "matched": False, "error": "Face recognition unavailable on this server"}, 503
        image = request.files.get("image")
        if image is None or not image.filename:
            return {"success": False, "error": "image file is required"}, 400
        from jarvis.core.image_checks import BLANK_MESSAGE, upload_is_blank
        if upload_is_blank(image):
            return {"success": False, "matched": False, "blank_image": True, "error": BLANK_MESSAGE}, 422
        with _saved_upload(image) as path:
            result = _face_engine().recognize_face(path)

        face_id: str | None = None
        if result.matched and result.person and result.confidence >= 0.6:
            face_id = result.person.name
            cached = result.person.additional_data.get("dossier")
            # Dossiers cached before LinkedIn verification existed may carry a namesake's link.
            if cached and not cached.get("linkedin_checked"):
                cached = None
            if not cached:
                entry = vision_osint_store.get(face_id)
                if not entry or entry["status"] == "error":
                    vision_osint_store.set_pending(face_id, face_id)
                    def _bg_research(name: str, fid: str) -> None:
                        try:
                            from jarvis.services.people_research import research_person
                            _ad = result.person.additional_data if result.person else {}
                            profile = research_person(
                                name,
                                company=str(_ad.get("organization") or ""),
                                role=str(getattr(result.person, "role", "") or ""),
                                llm=llm,
                            )
                            dossier = {
                                "subject": name,
                                "kind": "person",
                                "linkedin_checked": True,
                                **({"linkedin_url": profile.linkedin_url} if profile.linkedin_url else {}),
                                "summary": profile.summary,
                                "sections": {
                                    "Career": profile.current_role or profile.company or "",
                                    "Education": "; ".join(profile.education),
                                    "Notable Work": "; ".join(profile.notable_work),
                                    "Online Presence": " ".join(profile.public_links),
                                },
                                "sources": [{"title": s, "url": s, "snippet": ""} for s in profile.sources],
                            }
                            vision_osint_store.set_done(fid, dossier)
                            if _face_engine():
                                person = next((p for p in _face_engine().known_faces if p.name == name), None)
                                if person:
                                    person.additional_data["dossier"] = dossier
                                    _face_engine().save()
                        except Exception as exc:
                            vision_osint_store.set_error(fid, str(exc))
                    import threading
                    threading.Thread(target=_bg_research, args=(face_id, face_id), daemon=True).start()

        return {
            "success": True,
            "matched": result.matched,
            "confidence": result.confidence,
            "processing_time": result.processing_time,
            "person": _person_to_dict(result.person, _current_namespace()) if result.person else None,
            "formatted_result": format_recognition_result(result),
            "error": result.error_message,
            "face_id": face_id,
            "saved_to_db": bool(result.matched),
        }, 200

    # Frontend dashboard expects this name; we keep the route as an alias.
    app.add_url_rule("/api/camera/recognize", view_func=identify_face, methods=["POST"])

    def _require_organizer():
        """Return a 403 response tuple if the caller lacks organizer/admin role."""
        user = getattr(request, "current_user", {})
        # Scanner tokens may never modify the face DB or mint tokens.
        if user.get("type") == "scanner":
            return {"error": "organizer or admin role required"}, 403
        # Role enforcement is opt-in (JARVIS_FACE_ADMIN_ONLY=true); by default any
        # authenticated user manages their own per-user face namespace.
        if os.getenv("JARVIS_FACE_ADMIN_ONLY", "false").lower() in ("1", "true", "yes"):
            if user.get("role") not in ("admin", "organizer"):
                return {"error": "organizer or admin role required"}, 403
        return None

    # ── Scanner token management ──────────────────────────────────────────

    @app.post("/api/scanner-token")
    def create_scanner_token() -> tuple[dict, int]:
        """Generate a short-lived scanner token for an event.

        Body (JSON):
          event_name     — label shown on the scanner page (optional)
          duration_hours — token lifetime, 1–72 (default: 8)

        Returns the token and an expiry timestamp.
        Only organizers and admins can call this.
        """
        err = _require_organizer()
        if err:
            return err
        body = request.get_json(silent=True) or {}
        event_name = str(body.get("event_name", "")).strip()[:120]
        duration_hours = max(1, min(72, int(body.get("duration_hours", 8))))
        organizer_id = getattr(request, "current_user", {}).get("sub", "unknown")
        token = _auth_mgr.create_scanner_token(organizer_id, event_name, duration_hours)
        _origin = request.headers.get("Origin", "").rstrip("/")
        _base = _origin if _origin in _frontend_urls else (_frontend_urls[0] if os.getenv("FRONTEND_URL") else "")
        if not _base:
            for _hdr in ("Origin", "Referer"):
                _pu = urllib.parse.urlparse(request.headers.get(_hdr, ""))
                if _pu.scheme in ("http", "https") and _pu.netloc:
                    _base = f"{_pu.scheme}://{_pu.netloc}"
                    break
        if not _base:
            _base = request.host_url.rstrip("/")
        from datetime import datetime, timedelta, timezone
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=duration_hours)).isoformat()
        return {
            "token": token,
            "event_name": event_name,
            "duration_hours": duration_hours,
            "expires_at": expires_at,
            "scan_url": f"{_base}/scan?token={urllib.parse.quote(token)}&event={urllib.parse.quote(event_name)}",
        }, 201

    @app.post("/api/face/add-person")
    def face_add_person() -> tuple[dict, int]:
        """Upload one or more face images for a named person.

        Form fields:
          name  — person's display name (required)
          image — one or more image files (required)
        """
        err = _require_organizer()
        if err:
            return err
        if _face_engine() is None:
            return {"success": False, "error": "Face recognition unavailable"}, 503
        name = (request.form.get("name") or "").strip()
        if not name:
            return {"success": False, "error": "name is required"}, 400
        organization = (request.form.get("organization") or "").strip() or None
        uploads = request.files.getlist("image")
        uploads = [f for f in uploads if f and f.filename]
        if not uploads:
            return {"success": False, "error": "at least one image file is required"}, 400

        # Save images permanently under data/faces/<name>/
        person_dir = _face_engine().data_dir / secure_filename(name)
        person_dir.mkdir(parents=True, exist_ok=True)
        saved_paths: list[str] = []
        tmp_paths: list[str] = []
        try:
            for i, upload in enumerate(uploads):
                original = secure_filename(upload.filename or "face.jpg")
                suffix = Path(original).suffix or ".jpg"
                # Write to temp first, then move to permanent location
                fd, tmp = tempfile.mkstemp(suffix=suffix)
                os.close(fd)
                upload.save(tmp)
                tmp_paths.append(tmp)
                dest = str(person_dir / f"{i:03d}{suffix}")
                os.replace(tmp, dest)
                saved_paths.append(dest)

            metadata = {"organization": organization} if organization else {}
            person = _face_engine().add_person(name=name, image_paths=saved_paths, metadata=metadata)
            if person is None:
                # Clean up saved images if encoding failed
                for p in saved_paths:
                    try:
                        os.unlink(p)
                    except OSError:
                        pass
                return {
                    "success": False,
                    "error": "No face detected in the uploaded image. Make sure the face is clearly visible, well-lit, and looking roughly toward the camera.",
                }, 422

            person_dict = _person_to_dict(person, _current_namespace())
            return {
                "success": True,
                "name": person.name,
                "images_added": len(saved_paths),
                "statistics": _face_engine().get_statistics(),
                "person": person_dict,
                "id": person.name,
                "role": person_dict["role"],
                "image_url": person_dict["image_url"],
            }, 200
        finally:
            # Only clean up any remaining temp files (already replaced above)
            for p in tmp_paths:
                try:
                    if os.path.exists(p):
                        os.unlink(p)
                except OSError:
                    pass

    @app.post("/api/face/process-excel")
    def face_process_excel() -> tuple[dict, int]:
        err = _require_organizer()
        if err:
            return err
        if _face_engine() is None:
            return {"success": False, "error": "Face recognition unavailable"}, 503
        excel = request.files.get("excel_file")
        if excel is None or not excel.filename:
            return {"success": False, "error": "excel_file is required"}, 400
        images_folder = (request.form.get("images_folder") or "").strip() or None
        tolerance = request.form.get("tolerance")
        if tolerance:
            try:
                _face_engine().tolerance = float(tolerance)
            except ValueError:
                return {"success": False, "error": "tolerance must be a number"}, 400
        with _saved_upload(excel, suffix=".xlsx") as path:
            try:
                added = _face_engine().load_from_excel(path, images_folder=images_folder)
            except ValueError as exc:
                return {"success": False, "error": str(exc)}, 400
        return {
            "success": True,
            "message": f"Imported {added} people.",
            "statistics": _face_engine().get_statistics(),
        }, 200

    @app.get("/api/face/statistics")
    def face_statistics() -> tuple[dict, int]:
        if _face_engine() is None:
            return {"statistics": {"total_people": 0}, "error": "Face recognition unavailable"}, 503
        return {"statistics": _face_engine().get_statistics()}, 200

    @app.get("/api/face/image")
    def face_image():
        """Serve a person's primary face photo by name.

        Accepts an optional ?ns=<namespace> param so <img> tags (which
        cannot send auth headers) can still target the right face DB.
        Falls back to the current authenticated namespace when ns is absent.
        """
        name = request.args.get("name", "").strip()
        if not name:
            return {"error": "name is required"}, 400

        # This route is public (so <img> works), so access is decided here:
        # a valid signed link, or — when auth is on — a valid bearer token for
        # the same account. A bare ?ns=<user id> is not enough.
        ns = request.args.get("ns", "").strip()
        if ns and _signing.verify("face", ns, name, request.args.get("exp", ""), request.args.get("sig", "")):
            pass
        elif not _auth_enabled:
            ns = ns or _current_namespace()
        else:
            hdr = request.headers.get("Authorization", "")
            payload = _auth_mgr.decode_access_token(hdr[7:]) if hdr.startswith("Bearer ") else None
            if payload is None or not payload.get("sub"):
                return {"error": "forbidden"}, 403
            ns = payload["sub"]
        engine = _get_face_engine(ns)
        if engine is None:
            return {"error": "person or image not found"}, 404

        person = next(
            (p for p in engine.known_faces if p.name.lower() == name.lower()),
            None,
        )
        if not person or not person.primary_image_path:
            return {"error": "person or image not found"}, 404

        stored = person.primary_image_path
        p = Path(stored)

        # Resolve relative paths against multiple candidate bases.
        candidates = [p]
        if not p.is_absolute():
            candidates = [
                Path.cwd() / stored,
                engine.data_dir.parent.parent / stored,
                engine.data_dir.parent / stored,
                engine.data_dir / stored,
            ]

        img_path = next((c for c in candidates if c.exists()), None)
        if img_path is None:
            return {"error": "image file not found on disk"}, 404

        mime = "image/png" if img_path.suffix.lower() == ".png" else "image/jpeg"
        return send_file(str(img_path.resolve()), mimetype=mime)

    def _vision_top_level(results: dict) -> dict:
        """Flat convenience fields mirrored from `results` for UI consumption."""
        desc = results.get("description") or results.get("scene_description") or ""
        objects = results.get("objects") or results.get("objects_detected") or []
        scene_type = results.get("scene_type") or ""
        mood = results.get("mood") or ""
        env_bits = [b for b in (scene_type, mood) if b and str(b).lower() != "unknown"]
        if not env_bits and results.get("colors"):
            env_bits = [", ".join(str(c) for c in results["colors"][:3])]
        hay = (desc + " " + " ".join(str(o) for o in objects)).lower()
        threat = "low"
        if any(k in hay for k in ("weapon", "gun", "knife", "firearm", "explosion", "fire ", "blood", "violence")):
            threat = "high"
        elif any(k in hay for k in ("crowd", "smoke", "intruder", "mask", "broken", "damage", "fight", "suspicious")):
            threat = "medium"
        return {
            "description": desc,
            "scene_type": scene_type,
            "objects": objects,
            "environment": ", ".join(env_bits),
            "threat_level": threat,
        }

    @app.post("/api/vision/analyze")
    def vision_analyze() -> tuple[dict, int]:
        if scene_analyzer is None:
            return {"error": "Scene analysis unavailable on this server"}, 503
        image = request.files.get("image")
        if image is None or not image.filename:
            return {"error": "image file is required"}, 400
        from jarvis.core.image_checks import BLANK_MESSAGE, upload_is_blank
        if upload_is_blank(image):
            return {"error": BLANK_MESSAGE, "blank_image": True}, 422
        # Persist a copy of the upload so /api/vision/history can show it.
        capture_name = f"{int(datetime.now(timezone.utc).timestamp())}_{secure_filename(image.filename)}"
        capture_path = _user_captures_dir() / capture_name
        image.save(capture_path)
        scene = scene_analyzer.describe_scene(str(capture_path))
        results = {
            "description": scene.description,
            "scene_description": scene.description,
            "confidence": scene.confidence,
            "objects": scene.objects_detected,
            "objects_detected": scene.objects_detected,
            "scene_type": scene.scene_type,
            "colors": scene.colors,
            "mood": scene.mood,
            "model_used": scene.model_used,
        }
        entry_id = scene_history.record(
            {**results, "model_used": scene.model_used},
            image_url=f"/api/captures/{_capture_owner()}/{capture_name}",
            user_id=_uid(),
        ) if scene_history else None
        return {
            **_vision_top_level(results),
            "id": entry_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "image_url": f"/api/captures/{_capture_owner()}/{capture_name}",
            "results": results,
            "model_used": scene.model_used,
            "processing_time": scene.processing_time,
        }, 200

    @app.post("/api/glasses/photo")
    def glasses_photo() -> tuple[dict, int]:
        """Accepts a photo shared from smart glasses (e.g. Meta Ray-Ban) and runs scene analysis."""
        if scene_analyzer is None:
            return {"error": "Scene analysis unavailable on this server"}, 503
        image = request.files.get("image") or request.files.get("photo")
        if image is None or not image.filename:
            return {"error": "image or photo file is required"}, 400
        capture_name = f"{int(datetime.now(timezone.utc).timestamp())}_{secure_filename(image.filename)}"
        capture_path = _user_captures_dir() / capture_name
        image.save(capture_path)
        scene = scene_analyzer.describe_scene(str(capture_path))
        results = {
            "description": scene.description,
            "scene_description": scene.description,
            "confidence": scene.confidence,
            "objects": scene.objects_detected,
            "objects_detected": scene.objects_detected,
            "scene_type": scene.scene_type,
            "colors": scene.colors,
            "mood": scene.mood,
            "model_used": scene.model_used,
        }
        entry_id = scene_history.record(
            {**results, "model_used": scene.model_used},
            image_url=f"/api/captures/{_capture_owner()}/{capture_name}",
            user_id=_uid(),
        ) if scene_history else None
        return {
            **_vision_top_level(results),
            "id": entry_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "image_url": f"/api/captures/{_capture_owner()}/{capture_name}",
            "results": results,
            "source": "glasses",
            "model_used": scene.model_used,
            "processing_time": scene.processing_time,
        }, 200

    @app.post("/api/vision/reverse-search")
    def vision_reverse_search() -> tuple[dict, int]:
        """Reverse image search via Google Vision Web Detection."""
        image = request.files.get("image")
        if image is None:
            return {"error": "image file required"}, 400
        image_bytes = image.read()
        from jarvis.core.image_checks import BLANK_MESSAGE, is_blank_image
        if is_blank_image(image_bytes):
            return {"error": BLANK_MESSAGE, "blank_image": True, "candidates": []}, 422
        from jarvis.services.reverse_image_search import reverse_search_image
        result = reverse_search_image(image_bytes)
        return result, 200

    @app.get("/api/vision/history")
    def vision_history() -> tuple[dict, int]:
        try:
            limit = max(1, min(int(request.args.get("limit", 50)), 200))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        return {"history": scene_history.recent(limit=limit, user_id=_uid())}, 200

    @app.get("/api/vision/stats")
    def vision_stats() -> tuple[dict, int]:
        return {"stats": scene_history.stats(user_id=_uid())}, 200

    @app.get("/api/captures/<path:filename>")
    def serve_capture(filename: str):
        from flask import send_from_directory

        # Captures live in <captures>/<owner>/<file>; only the owner may read them.
        owner, _, rest = filename.partition("/")
        if not rest or owner != _capture_owner():
            return {"error": "not found"}, 404
        return send_from_directory((captures_dir / owner).resolve(), rest)

    @app.get("/api/face/list")
    def face_list() -> tuple[dict, int]:
        """Return all enrolled people with their metadata and avatar URLs."""
        if _face_engine() is None:
            return {"people": []}, 200
        ns = _current_namespace()
        return {"people": [_person_to_dict(p, ns) for p in _face_engine().known_faces]}, 200

    @app.delete("/api/face/person/<name>")
    def face_delete_person(name: str) -> tuple[dict, int]:
        """Remove an enrolled person by name."""
        err = _require_organizer()
        if err:
            return err
        if _face_engine() is None:
            return {"success": False, "error": "Face recognition unavailable"}, 503
        removed = _face_engine().remove_person(name)
        if not removed:
            return {"success": False, "error": f"Person '{name}' not found"}, 404
        return {"success": True, "remaining": len(_face_engine().known_faces)}, 200

    @app.post("/api/face/person/<name>/dossier")
    def face_save_dossier(name: str) -> tuple[dict, int]:
        """Cache a research dossier against a known person so repeat scans
        return it instantly without re-running the research pipeline."""
        if _face_engine() is None:
            return {"success": False, "error": "Face recognition unavailable"}, 503
        payload = request.get_json(silent=True) or {}
        dossier = payload.get("dossier")
        if not dossier:
            return {"success": False, "error": "dossier is required"}, 400
        person = next((p for p in _face_engine().known_faces if p.name == name), None)
        if person is None:
            return {"success": False, "error": f"Person '{name}' not found"}, 404
        person.additional_data["dossier"] = dossier
        person.additional_data["dossier_cached_at"] = datetime.now(timezone.utc).isoformat()
        _face_engine().save()
        return {"success": True}, 200

    @app.post("/api/face/reencode-all")
    def face_reencode_all() -> tuple[dict, int]:
        """Re-run InsightFace encoding on every person's stored image paths.

        Called after upgrading from dlib to InsightFace — all existing
        128-dim encodings are empty; this rebuilds them from the saved images.
        """
        if _face_engine() is None:
            return {"error": "Face recognition unavailable"}, 503
        results = []
        for person in _face_engine().known_faces:
            valid_paths = [p for p in person.image_paths if os.path.exists(p)]
            new_encs = [enc for p in valid_paths if (enc := _face_engine().encode(p)) is not None]
            person.face_encodings = new_encs
            results.append({"name": person.name, "encodings": len(new_encs), "paths_found": len(valid_paths)})
        _face_engine().save()
        ok = [r for r in results if r["encodings"] > 0]
        failed = [r for r in results if r["encodings"] == 0]
        return {"reencoded": len(ok), "count": len(ok), "failed": len(failed), "details": results}, 200

    @app.post("/api/face/export")
    def face_export() -> tuple[dict, int]:
        """Dump the known-faces metadata (no encodings) to disk."""
        if _face_engine() is None:
            return {"success": False, "error": "Face recognition unavailable"}, 503
        export_path = captures_dir.parent / "faces_export.json"
        payload = {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "tolerance": _face_engine().tolerance,
            "people": [
                {
                    "name": p.name,
                    "age": p.age,
                    "gender": p.gender,
                    "profession": p.profession,
                    "image_count": len(p.image_paths),
                    "encoding_count": len(p.face_encodings),
                    "additional_data": p.additional_data,
                }
                for p in _face_engine().known_faces
            ],
        }
        export_path.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
        return {"success": True, "path": str(export_path), "people": len(payload["people"])}, 200

    # ── discoveries (event-grouped saved contacts) ────────────────────────

    @app.post("/api/discoveries")
    def discovery_save() -> tuple[dict, int]:
        """Save a scanned person into the caller's personal discovery log.

        Body (JSON):
          name             — person's display name (required)
          event_name       — event context, e.g. "TechCrunch 2026" (default "General")
          profession       — optional job title / role
          photo_url        — optional face image URL
          source_namespace — optional organizer user_id this came from
          notes            — optional free-text notes
        """
        body = request.get_json(silent=True) or {}
        name = (body.get("name") or "").strip()
        if not name:
            return {"error": "name is required"}, 400
        store = _discovery_store()
        discovery = store.save(
            name=name,
            profession=body.get("profession"),
            photo_url=body.get("photo_url"),
            event_name=(body.get("event_name") or "General").strip(),
            notes=body.get("notes"),
            source_namespace=body.get("source_namespace"),
            organization=(body.get("organization") or None),
        )
        return discovery, 201

    @app.get("/api/discoveries")
    def discovery_list() -> tuple[dict, int]:
        """List the caller's saved discoveries, optionally filtered by event.

        Query params:
          event — filter to a single event name (optional)
        """
        event = request.args.get("event")
        store = _discovery_store()
        if event:
            items = store.list_all(event_name=event)
            return {"discoveries": items, "total": len(items)}, 200
        grouped = store.grouped_by_event()
        events_meta = store.list_events()
        total = sum(e["count"] for e in events_meta)
        return {"grouped": grouped, "events": events_meta, "total": total}, 200

    @app.get("/api/discoveries/events")
    def discovery_events() -> tuple[dict, int]:
        """List all event names with counts."""
        return {"events": _discovery_store().list_events()}, 200

    @app.patch("/api/discoveries/<discovery_id>")
    def discovery_update(discovery_id: str) -> tuple[dict, int]:
        """Update the notes on a saved discovery."""
        body = request.get_json(silent=True) or {}
        store = _discovery_store()
        if "notes" in body or "organization" not in body:
            ok = store.update_notes(discovery_id, body.get("notes", "") or "")
        else:
            ok = store.get(discovery_id) is not None
        if ok and "organization" in body:
            store.update_organization(discovery_id, body.get("organization") or "")
        if not ok:
            return {"error": "discovery not found"}, 404
        item = store.get(discovery_id) or {}
        return {**item, "success": True, "discovery": item}, 200

    @app.delete("/api/discoveries/<discovery_id>")
    def discovery_delete(discovery_id: str) -> tuple[dict, int]:
        """Remove a saved discovery."""
        ok = _discovery_store().delete(discovery_id)
        if not ok:
            return {"error": "discovery not found"}, 404
        return {"success": True}, 200

    # ── system control ────────────────────────────────────────────────

    @app.post("/api/system/open-application")
    def system_open_app() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        name = (payload.get("name") or "").strip()
        if not name:
            return {"success": False, "error": "name is required"}, 400
        try:
            action_id = system_controller.open_application(
                name=name,
                args=payload.get("args") or [],
                user_id=payload.get("user_id", "default"),
            )
        except (ValueError, PermissionError) as exc:
            return {"success": False, "error": str(exc)}, 400
        return {"success": True, "action_id": action_id, "result": "Awaiting confirmation."}, 200

    @app.post("/api/system/control-files")
    def system_control_files() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        op = (payload.get("action") or payload.get("op") or "").strip()
        path = (payload.get("path") or "").strip()
        if not op or not path:
            return {"success": False, "error": "action and path are required"}, 400
        try:
            action_id = system_controller.control_files(
                op=op,
                path=path,
                target_path=payload.get("target_path"),
                user_id=payload.get("user_id", "default"),
            )
        except (ValueError, PermissionError) as exc:
            return {"success": False, "error": str(exc)}, 400
        return {"success": True, "action_id": action_id, "result": "Awaiting confirmation."}, 200

    @app.post("/api/system/send-message")
    def system_send_message() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        platform_name = (payload.get("platform") or "").strip()
        to = (payload.get("to") or "").strip()
        message = payload.get("message") or ""
        if not platform_name or not to or not message:
            return {"success": False, "error": "platform, to, message are required"}, 400
        action_id = system_controller.send_message(
            platform_name=platform_name,
            to=to,
            message=message,
            user_id=payload.get("user_id", "default"),
        )
        return {"success": True, "action_id": action_id, "result": "Awaiting confirmation."}, 200

    @app.post("/api/system/confirm-action")
    def system_confirm_action() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        action_id = payload.get("action_id")
        confirmed = bool(payload.get("confirmed"))
        if not action_id:
            return {"success": False, "error": "action_id is required"}, 400
        if not system_controller.confirm(action_id, confirmed):
            return {"success": False, "error": "Action not found in pending."}, 404
        return {
            "success": True,
            "message": "Action approved." if confirmed else "Action denied.",
        }, 200

    @app.get("/api/system/pending-confirmations")
    def system_pending_confirmations() -> tuple[dict, int]:
        return {"success": True, "confirmations": system_controller.get_pending()}, 200

    @app.get("/api/system/action-history")
    def system_action_history() -> tuple[dict, int]:
        try:
            limit = max(1, min(int(request.args.get("limit", 50)), 500))
            offset = max(0, int(request.args.get("offset", 0)))
        except ValueError:
            return {"success": False, "error": "limit/offset must be integers"}, 400
        history, total = system_controller.get_history(limit=limit, offset=offset)
        return {"success": True, "history": history, "total": total}, 200

    @app.post("/api/system/action-history/bulk-delete")
    def system_bulk_delete_history() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        action_ids = payload.get("action_ids") or []
        if not isinstance(action_ids, list):
            return {"success": False, "error": "action_ids must be a list"}, 400
        deleted = system_controller.bulk_delete_history(action_ids)
        return {"success": True, "deleted_count": deleted, "message": f"Removed {deleted} entries."}, 200

    @app.delete("/api/system/action-history/<action_id>")
    def system_delete_history_entry(action_id: str) -> tuple[dict, int]:
        if system_controller.delete_history_entry(action_id):
            return {"success": True, "message": "Entry deleted."}, 200
        return {"success": False, "error": "Entry not found."}, 404

    @app.get("/api/system/info")
    def system_info() -> tuple[dict, int]:
        return {"success": True, "info": ActionController.get_system_info()}, 200

    # `/api/system-status` is what the frontend uses for the system widget;
    # it returns the same payload as `/api/system/info`. Legacy code never
    # implemented this route so the dashboard was always broken.
    app.add_url_rule("/api/system-status", view_func=system_info, methods=["GET"])

    @app.get("/api/system/applications")
    def system_applications() -> tuple[dict, int]:
        return {"success": True, "applications": ActionController.get_available_applications()}, 200

    # ── voice ────────────────────────────────────────────────────────

    @app.post("/api/voice/transcribe")
    def voice_transcribe() -> tuple[dict, int]:
        audio = request.files.get("audio") or request.files.get("file")
        if audio is None or not audio.filename:
            return {"error": "audio file is required"}, 400
        with _saved_upload(audio) as path:
            text = transcriber.transcribe(path)
        if text is None:
            return {"error": "Transcription is not configured (set OPENAI_API_KEY)."}, 503
        return {"text": text}, 200

    @app.post("/api/voice/speak")
    def voice_speak() -> tuple:
        from flask import Response

        payload = request.get_json(silent=True) or {}
        text = (payload.get("text") or "").strip()
        language = (payload.get("language") or "en").strip()
        if not text:
            return {"error": "text is required"}, 400
        audio_bytes = synthesizer.synthesize(text, language=language)
        if audio_bytes is None:
            return {"error": "TTS is not configured (set ELEVENLABS_API_KEY)."}, 503
        return Response(audio_bytes, mimetype="audio/mpeg")

    # ── dashboard ────────────────────────────────────────────────────

    @app.get("/api/dashboard/history")
    def dashboard_history() -> tuple[dict, int]:
        try:
            limit = int(request.args.get("limit", 100))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        return {"history": memory.recent(limit=min(limit, 500), user_id=_uid())}, 200

    @app.get("/api/dashboard/stats")
    def dashboard_stats() -> tuple[dict, int]:
        uid = _uid()
        return {
            "interactions": memory.count(user_id=uid),
            "notes": notes.count(user_id=uid),
            "plugins": len(plugins.list()),
            "people": _face_engine().get_statistics()["total_people"] if _face_engine() else 0,
        }, 200

    @app.route("/api/dashboard/notes", methods=["GET", "POST", "DELETE"])
    def dashboard_notes() -> tuple[dict, int]:
        uid = _uid()
        if request.method == "GET":
            return {"notes": notes.list(user_id=uid, kind="note")}, 200
        if request.method == "DELETE":
            note_id = request.args.get("id")
            if not note_id:
                return {"error": "id is required"}, 400
            return ({"deleted": True}, 200) if notes.delete(note_id, user_id=uid) else ({"error": "not found"}, 404)
        payload = request.get_json(silent=True) or {}
        content = (payload.get("content") or "").strip()
        if not content:
            return {"error": "content is required"}, 400
        return {"note": notes.add(
            content=content, title=payload.get("title"), user_id=uid,
            priority=payload.get("priority"), tags=payload.get("tags"),
            completed=bool(payload.get("completed", False)), kind="note",
        )}, 201

    # Alias for frontend which calls /api/notes directly
    app.add_url_rule("/api/notes", view_func=dashboard_notes, methods=["GET", "POST", "DELETE"])

    def _note_to_memory(n: dict) -> dict:
        return {
            "id": n.get("id", ""),
            "title": n.get("title") or n.get("content", "")[:40],
            "content": n.get("content", ""),
            "category": n.get("category") or "Personal",
            "importance": n.get("importance") or "Medium",
            "createdAt": n.get("created_at", ""),
            "tags": n.get("tags") or [],
        }

    @app.get("/api/memories")
    def list_memories() -> tuple[dict, int]:
        return [_note_to_memory(n) for n in notes.list(user_id=_uid(), kind="memory")], 200

    @app.post("/api/memories")
    def create_memory() -> tuple[dict, int]:
        uid = _uid()
        payload = request.get_json(silent=True) or {}
        content = (payload.get("content") or "").strip()
        if not content:
            return {"error": "content is required"}, 400
        note = notes.add(
            content=content,
            title=(payload.get("title") or "").strip() or None,
            user_id=uid,
            category=payload.get("category") or "Personal",
            importance=payload.get("importance") or "Medium",
            tags=payload.get("tags"),
            kind="memory",
        )
        return _note_to_memory(note), 201

    @app.delete("/api/memories/<memory_id>")
    def delete_memory(memory_id: str) -> tuple[dict, int]:
        return ({"ok": True}, 200) if notes.delete(memory_id, user_id=_uid()) else ({"error": "not found"}, 404)

    @app.delete("/api/memories")
    def clear_memories() -> tuple[dict, int]:
        uid = _uid()
        all_notes = notes.list(user_id=uid, kind="memory")
        for n in all_notes:
            notes.delete(n["id"], user_id=uid)
        return {"ok": True, "deleted": len(all_notes)}, 200

    # ── unowned data (saved before every code path carried the user) ───────

    def _unowned_guard():
        if not _auth_enabled:
            return {"error": "Accounts are not enabled, so nothing is owned by a user."}, 400
        if not _is_admin():
            return {"error": "Admin account required."}, 403
        return None

    @app.get("/api/admin/unowned-data")
    def unowned_data() -> tuple[dict, int]:
        denied = _unowned_guard()
        if denied:
            return denied
        return {"notes": notes.count_unowned(), "reminders": reminders.count_unowned()}, 200

    @app.post("/api/admin/unowned-data/assign")
    def assign_unowned_data() -> tuple[dict, int]:
        """Give every ownerless note/memory/reminder to the calling admin."""
        denied = _unowned_guard()
        if denied:
            return denied
        uid = _uid()
        moved = {"notes": notes.assign_unowned(uid), "reminders": reminders.assign_unowned(uid)}
        logger.info("Admin %s adopted unowned data: %s", uid, moved)
        return {"ok": True, **moved}, 200

    @app.patch("/api/notes/<note_id>")
    def update_note(note_id: str) -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        updated = notes.update(
            note_id, title=payload.get("title"), content=payload.get("content"), user_id=_uid(),
            priority=payload.get("priority"), tags=payload.get("tags"),
            completed=payload.get("completed"),
        )
        if updated is None:
            return {"error": "note not found"}, 404
        return {"note": updated}, 200

    @app.delete("/api/notes/<note_id>")
    def delete_note_by_path(note_id: str) -> tuple[dict, int]:
        return ({"deleted": True}, 200) if notes.delete(note_id, user_id=_uid()) else ({"error": "not found"}, 404)

    _SETTING_WRITE_MAP = {
        "language": "preferred_language",
        "speak_replies": "auto_speak_responses",
        "personality": "personality_mode",
        "model": "llm_model",
    }

    def _settings_view(data: dict) -> dict:
        """Mask secrets and add the UI's alias keys (additive; originals are kept)."""
        out = dict(data)
        token = out.get("ha_token") or ""
        out["ha_token_set"] = bool(token)
        out["ha_token"] = "***" if token else ""
        tw_token = out.get("twilio_auth_token") or ""
        out["twilio_token_set"] = bool(tw_token)
        out["twilio_auth_token"] = "***" if tw_token else ""
        out.pop("permissions", None)  # managed via /api/permissions only
        out.setdefault("llm_model", llm.model)
        out["model"] = out.get("llm_model") or llm.model
        out["language"] = out.get("preferred_language", "auto")
        out["speak_replies"] = bool(out.get("auto_speak_responses", False))
        out["personality"] = out.get("personality_mode") or "Standard"
        out.setdefault("personality_mode", out["personality"])
        return out

    def _settings_write(payload: dict) -> dict:
        values = {k: v for k, v in payload.items() if k != "permissions"}
        for fe_key, be_key in _SETTING_WRITE_MAP.items():
            if fe_key in values:
                values[be_key] = values[fe_key]
        # The UI echoes the masked token back; never overwrite the stored one with it.
        if values.get("ha_token") == "***":
            values.pop("ha_token")
        if values.get("twilio_auth_token") == "***":
            values.pop("twilio_auth_token")
        # Model and Home Assistant settings are shared by every user of this
        # server, so only an admin may change them when auth is enabled.
        if _auth_enabled:
            role = getattr(request, "current_user", {}).get("role")
            if role != "admin":
                for k in SERVER_WIDE_KEYS:
                    values.pop(k, None)
        saved = settings.update(user_id=_uid(), **values)
        if values.get("llm_model"):
            llm.model = values["llm_model"]
        return saved

    @app.route("/api/dashboard/settings", methods=["GET", "POST"])
    def dashboard_settings() -> tuple[dict, int]:
        if request.method == "GET":
            return {"settings": _settings_view(settings.get_all(user_id=_uid()))}, 200
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return {"error": "settings payload must be an object"}, 400
        return {"settings": _settings_view(_settings_write(payload))}, 200

    @app.route("/api/settings", methods=["GET", "POST"])
    def api_settings() -> tuple[dict, int]:
        if request.method == "GET":
            data = _settings_view(settings.get_all(user_id=_uid()))
            data["llm_provider"] = llm.provider.name
            from jarvis.core.providers import PROVIDERS
            data["available_providers"] = [
                {"id": p.name, "default_model": p.default_chat_model}
                for p in PROVIDERS.values()
            ]
            return {"settings": data}, 200
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return {"error": "settings payload must be an object"}, 400
        return {"settings": _settings_view(_settings_write(payload))}, 200

    @app.post("/api/dashboard/quick-commands")
    def dashboard_quick_commands() -> tuple[dict, int]:
        # Same handler shape as /api/chat — the frontend's quick commands
        # are just chat messages dispatched without the user typing.
        payload = request.get_json(silent=True) or {}
        message = (payload.get("command") or payload.get("message") or "").strip()
        if not message:
            return {"error": "command is required"}, 400
        uid = _uid()
        intent = parser.parse_intent(message)
        intent["_user_id"] = uid
        if _regex_handles(intent):
            response = actions.execute_action(intent)
        else:
            plugin_response = plugins.dispatch(message, user_id=uid)
            response = plugin_response if plugin_response is not None else llm.query_llm(message, memory=_build_context(memory, user_id=uid))
        interaction_id = memory.store_interaction(message, response, intent_type=intent.get("type"), user_id=uid)
        sem_memory.index_interaction(interaction_id, message, user_id=uid)
        return {"response": response, "intent": intent.get("type")}, 200

    # ── knowledge base ───────────────────────────────────────────────

    @app.post("/api/knowledge/add")
    def knowledge_add() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        title = (payload.get("title") or "").strip()
        content = (payload.get("content") or "").strip()
        if not title or not content:
            return {"error": "title and content are required"}, 400
        return {"entry": knowledge.add(title=title, content=content, tags=payload.get("tags"), user_id=_uid())}, 201

    @app.get("/api/knowledge/search")
    def knowledge_search() -> tuple[dict, int]:
        uid = _uid()
        query = (request.args.get("q") or "").strip()
        try:
            limit = int(request.args.get("limit", 20))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        results = knowledge.list_all(limit=limit, user_id=uid) if not query else knowledge.search(query, limit=limit, user_id=uid)
        return {"results": results}, 200

    @app.get("/api/knowledge")
    def knowledge_list() -> tuple[dict, int]:
        try:
            limit = int(request.args.get("limit", 200))
        except ValueError:
            return {"error": "limit must be an integer"}, 400
        return {"entries": knowledge.list_all(limit=min(max(limit, 1), 1000), user_id=_uid())}, 200

    @app.delete("/api/knowledge/<entry_id>")
    def knowledge_delete(entry_id: str) -> tuple[dict, int]:
        if knowledge.delete(entry_id, user_id=_uid()):
            return {"deleted": True}, 200
        return {"error": "not found"}, 404

    # ── emotion analysis ─────────────────────────────────────────────

    @app.post("/api/analyze-emotion")
    def analyze_emotion() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        text = (payload.get("text") or "").strip()
        if not text:
            return {"error": "text is required"}, 400
        result = emotion.analyze(text)
        return {
            "emotion": result.emotion,
            "sentiment": result.sentiment,
            "confidence": result.confidence,
            "method": result.method,
        }, 200

    # ── reminders ────────────────────────────────────────────────────

    def _parse_when(value):
        """Parse an ISO-8601 timestamp (or epoch seconds) into an aware datetime; None if invalid."""
        if value is None or value == "":
            return None
        try:
            if isinstance(value, (int, float)):
                return datetime.fromtimestamp(float(value), tz=timezone.utc)
            dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except (ValueError, OverflowError, OSError):
            return None

    @app.get("/api/reminders")
    def list_reminders() -> tuple[dict, int]:
        return {"reminders": reminders.list_all(user_id=_uid(), exclude_kind="timer")}, 200

    @app.post("/api/reminders")
    def create_reminder() -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        title = (payload.get("title") or payload.get("text") or "").strip()
        if not title:
            return {"error": "title is required"}, 400
        raw_when = payload.get("target_time", payload.get("due_at"))
        due = _parse_when(raw_when)
        if raw_when not in (None, "") and due is None:
            return {"error": "target_time must be an ISO-8601 timestamp"}, 400
        item = reminders.add(
            title, due_at=due, kind="reminder", user_id=_uid(),
            priority=payload.get("priority"), chime=payload.get("chime"),
        )
        return {"reminder": item, **item}, 201

    @app.patch("/api/reminders/<reminder_id>")
    def update_reminder(reminder_id: str) -> tuple[dict, int]:
        payload = request.get_json(silent=True) or {}
        due = None
        if "target_time" in payload or "due_at" in payload:
            raw_when = payload.get("target_time", payload.get("due_at"))
            due = _parse_when(raw_when)
            if due is None:
                return {"error": "target_time must be an ISO-8601 timestamp"}, 400
        dismissed = payload.get("dismissed")
        item = reminders.update(
            reminder_id, user_id=_uid(),
            dismissed=None if dismissed is None else bool(dismissed),
            due_at=due, priority=payload.get("priority"), chime=payload.get("chime"),
            text=(payload.get("title") or payload.get("text") or None),
        )
        if item is None:
            return {"error": "not found"}, 404
        return {"reminder": item, **item}, 200

    @app.get("/api/reminders/pending")
    def pending_reminders() -> tuple[dict, int]:
        return {"reminders": reminders.list_pending(user_id=_uid())}, 200

    @app.get("/api/reminders/due")
    def due_reminders() -> tuple[dict, int]:
        """Reminders whose time has come but haven't been acknowledged yet."""
        uid = _uid()
        due = reminders.list_due()
        if uid is not None:
            due = [r for r in due if r.get("user_id") == uid]
        return {"reminders": due}, 200

    def _timer_dict(r: dict) -> dict:
        now = datetime.now(timezone.utc)
        due = _parse_when(r.get("due_at"))
        created = _parse_when(r.get("created_at"))
        remaining = max(0, int((due - now).total_seconds())) if due else 0
        total = max(0, int((due - created).total_seconds())) if (due and created) else remaining
        label = r.get("text") or ""
        if label.lower().startswith("timer: "):
            label = label[7:]
        return {
            **r,
            "label": label or (r.get("text") or ""),
            "total_seconds": total,
            "remaining_seconds": 0 if r.get("fired") else remaining,
            "status": "done" if (r.get("fired") or remaining <= 0) else "running",
        }

    @app.get("/api/timers")
    def list_timers() -> tuple[dict, int]:
        uid = _uid()
        with reminders._lock, reminders._connect() as conn:
            if uid is not None:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE kind='timer' AND user_id=? ORDER BY created_at DESC",
                    (uid,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE kind='timer' ORDER BY created_at DESC"
                ).fetchall()
        return {"timers": [_timer_dict(reminders._to_dict(r)) for r in rows]}, 200

    @app.get("/api/timers/pending")
    def pending_timers() -> tuple[dict, int]:
        uid = _uid()
        with reminders._lock, reminders._connect() as conn:
            if uid is not None:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE kind='timer' AND fired=0 AND user_id=? ORDER BY due_at ASC",
                    (uid,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE kind='timer' AND fired=0 ORDER BY due_at ASC"
                ).fetchall()
        return {"timers": [_timer_dict(reminders._to_dict(r)) for r in rows]}, 200

    @app.delete("/api/reminders/<reminder_id>")
    def delete_reminder(reminder_id: str) -> tuple[dict, int]:
        if reminders.delete(reminder_id, user_id=_uid()):
            return {"deleted": True}, 200
        return {"error": "not found"}, 404

    # ── contacts ──────────────────────────────────────────────────────

    def _contact_out(c: dict) -> dict:
        out = dict(c)
        for key in ("phone", "whatsapp", "email", "notes"):
            out[key] = out.get(key) or ""
        out["phone_sms"] = out["phone"]
        return out

    def _contact_in(payload: dict) -> dict:
        """Map phone_sms -> phone; keep only known fields."""
        data = dict(payload)
        if not data.get("phone") and data.get("phone_sms"):
            data["phone"] = data["phone_sms"]
        return {k: data[k] for k in ("name", "phone", "whatsapp", "email", "notes") if k in data}

    @app.get("/api/contacts")
    def list_contacts() -> tuple[dict, int]:
        return {"contacts": [_contact_out(c) for c in contacts.list_all(user_id=_uid())]}, 200

    @app.post("/api/contacts")
    def create_contact() -> tuple[dict, int]:
        payload = _contact_in(request.get_json(silent=True) or {})
        name = (payload.get("name") or "").strip()
        if not name:
            return {"error": "name is required"}, 400
        c = contacts.add(
            name=name,
            user_id=_uid(),
            phone=payload.get("phone") or None,
            whatsapp=payload.get("whatsapp") or None,
            email=payload.get("email") or None,
            notes=payload.get("notes") or None,
        )
        return {"contact": _contact_out(c)}, 201

    @app.get("/api/contacts/search")
    def search_contacts() -> tuple[dict, int]:
        q = request.args.get("q", "").strip()
        if not q:
            return {"contacts": []}, 200
        return {"contacts": [_contact_out(c) for c in contacts.find_by_name(q, user_id=_uid())]}, 200

    @app.get("/api/contacts/<contact_id>")
    def get_contact(contact_id: str) -> tuple[dict, int]:
        c = contacts.get(contact_id, user_id=_uid())
        if not c:
            return {"error": "not found"}, 404
        return {"contact": _contact_out(c)}, 200

    @app.put("/api/contacts/<contact_id>")
    def update_contact(contact_id: str) -> tuple[dict, int]:
        payload = _contact_in(request.get_json(silent=True) or {})
        c = contacts.update(contact_id, user_id=_uid(), **payload)
        if not c:
            return {"error": "not found"}, 404
        return {"contact": _contact_out(c)}, 200

    @app.delete("/api/contacts/<contact_id>")
    def delete_contact(contact_id: str) -> tuple[dict, int]:
        if contacts.delete(contact_id, user_id=_uid()):
            return {"deleted": True}, 200
        return {"error": "not found"}, 404

    # ── autonomous scheduling ─────────────────────────────────────────

    def _job_out(d: dict) -> dict:
        out = dict(d)
        out["status"] = out.get("last_status") or "idle"
        out["next_run"] = out.get("next_run_at")
        return out

    @app.get("/api/schedules")
    def list_schedules() -> tuple[dict, int]:
        return {"jobs": [_job_out(j) for j in sched.list_all(user_id=_uid())]}, 200

    @app.post("/api/schedules")
    def create_schedule() -> tuple[dict, int]:
        """Create a new scheduled job.

        Body: { "name": str, "goal": str, "schedule_expr": str, "enabled": bool (opt) }
        """
        payload = request.get_json(silent=True) or {}
        name = (payload.get("name") or "").strip()
        goal = (payload.get("goal") or "").strip()
        expr = (payload.get("schedule_expr") or "").strip()
        if not name or not goal or not expr:
            return {"error": "name, goal, and schedule_expr are required"}, 400
        enabled = bool(payload.get("enabled", True))
        uid = _uid()
        try:
            job_id = sched.add(name=name, goal=goal, schedule_expr=expr, enabled=enabled, user_id=uid)
        except ValueError as exc:
            return {"error": str(exc)}, 400
        return {"job": _job_out(sched.get(job_id, user_id=uid).to_dict())}, 201

    @app.get("/api/schedules/<job_id>")
    def get_schedule(job_id: str) -> tuple[dict, int]:
        job = sched.get(job_id, user_id=_uid())
        if job is None:
            return {"error": "job not found"}, 404
        return _job_out(job.to_dict()), 200

    @app.delete("/api/schedules/<job_id>")
    def delete_schedule(job_id: str) -> tuple[dict, int]:
        if sched.remove(job_id, user_id=_uid()):
            return {"deleted": True, "id": job_id}, 200
        return {"error": "job not found"}, 404

    @app.patch("/api/schedules/<job_id>")
    def toggle_schedule(job_id: str) -> tuple[dict, int]:
        uid = _uid()
        payload = request.get_json(silent=True) or {}
        if "enabled" not in payload:
            return {"error": "enabled field is required"}, 400
        if not sched.set_enabled(job_id, bool(payload["enabled"]), user_id=uid):
            return {"error": "job not found"}, 404
        job = sched.get(job_id, user_id=uid)
        return _job_out(job.to_dict()), 200

    @app.post("/api/schedules/<job_id>/run")
    def run_schedule_now(job_id: str) -> tuple[dict, int]:
        """Trigger a scheduled job immediately (outside its schedule)."""
        task_id = sched.trigger(job_id, user_id=_uid())
        if task_id is None:
            return {"error": "job not found"}, 404
        return {"task_id": task_id, "status": "submitted"}, 202

    # ── OS / desktop control ──────────────────────────────────────────

    @app.get("/api/os/screenshot")
    def os_screenshot() -> tuple[dict, int]:
        """Capture the full screen and return as base64 PNG."""
        denied = _admin_only()
        if denied:
            return denied
        from jarvis.services.os_control import screenshot_b64
        result = screenshot_b64()
        if "error" in result:
            return {"error": result["error"]}, 503
        return result, 200

    @app.get("/api/os/screen-size")
    def os_screen_size() -> tuple[dict, int]:
        from jarvis.services.os_control import get_screen_size
        return get_screen_size(), 200

    @app.post("/api/os/action")
    def os_action() -> tuple[dict, int]:
        """Execute a desktop action (click, type, press, hotkey, scroll).

        Body: { "action": str, ...action-specific params }
        """
        denied = _admin_only()
        if denied:
            return denied
        if not permissions.is_granted(Permission.SYSTEM_CONTROL, user_id=_uid()):
            return {"error": "Permission denied: System Control is not enabled."}, 403
        from jarvis.services.os_control import perform_action
        payload = request.get_json(silent=True) or {}
        action = (payload.get("action") or "").strip()
        if not action:
            return {"error": "action is required"}, 400
        # Strip action key before passing kwargs
        kwargs = {k: v for k, v in payload.items() if k != "action"}
        result = perform_action(action, **kwargs)
        return {"result": result}, 200

    # ── Computer Use ──────────────────────────────────────────────────────

    @app.post("/api/computer-use")
    def cu_start() -> tuple[dict, int]:
        """Start a computer use task. Returns task_id immediately."""
        if not permissions.is_granted(Permission.COMPUTER_USE, user_id=_uid()):
            return {"error": "Permission denied: Computer Use is not enabled."}, 403
        payload = request.get_json(silent=True) or {}
        goal = (payload.get("goal") or "").strip()
        if not goal:
            return {"error": "goal is required"}, 400
        task_id, err, status = _begin_computer_task(goal, _uid())
        if err:
            return {"error": err}, status
        task = cu_mgr.get(task_id)
        body = task.to_dict(include_screenshots=False) if task else {}
        return {**body, "task_id": task_id, "status": "pending"}, 202

    # ── desktop agent: user-facing (normal login) ─────────────────────────
    _CONSENT_NEEDED = (
        {"error": "Please accept the screen-sharing notice first.", "consent_required": True},
        403,
    )

    @app.post("/api/desktop/consent")
    def desktop_consent() -> tuple[dict, int]:
        if not (request.get_json(silent=True) or {}).get("accept"):
            return {"error": "accept must be true"}, 400
        desktop_store.record_consent(_ukey(_uid()))
        return {"ok": True}, 200

    @app.post("/api/desktop/pair-code")
    def desktop_pair_code() -> tuple[dict, int]:
        if not desktop_store.has_consent(_ukey(_uid())):
            return _CONSENT_NEEDED
        code, ttl = desktop_store.new_code(_ukey(_uid()))
        return {"code": code, "expires_in": ttl}, 200

    @app.post("/api/desktop/enroll")
    def desktop_enroll() -> tuple[dict, int]:
        """The desktop app signs in with the user's account and gets its agent token directly."""
        body = request.get_json(silent=True) or {}
        key = _ukey(_uid())
        if body.get("consent"):
            desktop_store.record_consent(key)
        if not desktop_store.has_consent(key):
            return _CONSENT_NEEDED
        out = desktop_store.create_agent(key, str(body.get("name", "")))
        desktop_hub.touch(key)
        return {"agent_id": out["agent_id"], "token": out["token"]}, 200

    @app.get("/api/desktop/status")
    def desktop_status() -> tuple[dict, int]:
        from jarvis.services.os_control import unavailable_reason
        key = _ukey(_uid())
        return {
            "online": desktop_hub.is_online(key),
            "agents": desktop_store.list_for(key),
            "server_has_screen": unavailable_reason() is None and _is_admin(),
            "consented": desktop_store.has_consent(key),
            "consent_text": CONSENT_TEXT,
            "downloads": {
                "mac": os.getenv("SAKHA_MAC_DOWNLOAD_URL", "").strip(),
                "windows": os.getenv("SAKHA_WINDOWS_DOWNLOAD_URL", "").strip(),
            },
        }, 200

    @app.delete("/api/desktop/agents/<agent_id>")
    def desktop_agent_remove(agent_id: str) -> tuple[dict, int]:
        ok = desktop_store.remove(agent_id, _ukey(_uid()))
        return ({"ok": True}, 200) if ok else ({"error": "not found"}, 404)

    # ── desktop agent: called by the agent itself (paired token) ──────────
    def _agent_auth():
        header = request.headers.get("Authorization", "")
        return desktop_store.authenticate(header[7:] if header.startswith("Bearer ") else "")

    def _public_base() -> str:
        configured = os.getenv("BACKEND_URL", "").strip().rstrip("/")
        if configured:
            return configured
        proto = request.headers.get("X-Forwarded-Proto", request.scheme)
        host = request.headers.get("X-Forwarded-Host", request.host)
        return f"{proto}://{host}"

    @app.get("/api/desktop/agent/package")
    def desktop_agent_package():
        from flask import Response
        from jarvis.core.agent_package import build_zip
        return Response(build_zip(), mimetype="application/zip",
                        headers={"Content-Disposition": "attachment; filename=sakha-agent.zip"})

    @app.get("/api/desktop/agent/install.sh")
    def desktop_agent_install_script():
        from flask import Response
        from jarvis.core.agent_package import install_script
        return Response(install_script(_public_base()), mimetype="text/x-shellscript")

    @app.get("/api/desktop/agent/downloads")
    def desktop_agent_downloads() -> tuple[dict, int]:
        """Public: where to download the desktop app (shown on the landing page before sign-in)."""
        return {
            "mac": os.getenv("SAKHA_MAC_DOWNLOAD_URL", "").strip(),
            "windows": os.getenv("SAKHA_WINDOWS_DOWNLOAD_URL", "").strip(),
        }, 200

    @app.get("/api/desktop/agent/consent")
    def desktop_agent_consent() -> tuple[dict, int]:
        from jarvis.core.desktop_link import CONSENT_TEXT
        return {"text": CONSENT_TEXT}, 200

    @app.post("/api/desktop/agent/register")
    def desktop_agent_register() -> tuple[dict, int]:
        body = request.get_json(silent=True) or {}
        out = desktop_store.redeem(str(body.get("code", "")), str(body.get("name", "")))
        if out is None:
            return {"error": "That code is invalid or expired. Generate a new one."}, 400
        desktop_hub.touch(out["user_key"])
        return {"agent_id": out["agent_id"], "token": out["token"]}, 200

    @app.get("/api/desktop/agent/poll")
    def desktop_agent_poll() -> tuple[dict, int]:
        agent = _agent_auth()
        if agent is None:
            return {"error": "unauthorized"}, 401
        try:
            wait = min(10.0, max(0.0, float(request.args.get("wait", 3))))
        except ValueError:
            wait = 3.0
        cmd = desktop_hub.poll(agent["user_key"], wait)
        return ({"command": cmd} if cmd else {}), 200

    @app.post("/api/desktop/agent/result")
    def desktop_agent_result() -> tuple[dict, int]:
        agent = _agent_auth()
        if agent is None:
            return {"error": "unauthorized"}, 401
        body = request.get_json(silent=True) or {}
        ok = desktop_hub.deliver(agent["user_key"], str(body.get("id", "")), body.get("result") or {})
        return ({"ok": True}, 200) if ok else ({"error": "unknown command"}, 404)

    @app.post("/api/desktop/agent/prompt-answer")
    def desktop_agent_prompt_answer() -> tuple[dict, int]:
        agent = _agent_auth()
        if agent is None:
            return {"error": "unauthorized"}, 401
        body = request.get_json(silent=True) or {}
        ok = desktop_hub.answer_prompt(agent["user_key"], str(body.get("prompt_id", "")), bool(body.get("approved")))
        return ({"ok": True}, 200) if ok else ({"error": "unknown prompt"}, 404)

    @app.get("/api/computer-use")
    def cu_list() -> tuple[dict, int]:
        """List all computer use tasks (without screenshot data)."""
        return {"tasks": cu_mgr.list_all(user_id=_uid())}, 200

    @app.get("/api/computer-use/<task_id>")
    def cu_get(task_id: str) -> tuple[dict, int]:
        """Get full task status + steps. Latest step includes screenshot."""
        task = cu_mgr.get(task_id, user_id=_uid())
        if task is None:
            return {"error": "task not found"}, 404
        # Return all steps but only include screenshot for the latest one
        d = task.to_dict(include_screenshots=False)
        if task.steps:
            last = task.steps[-1].to_dict()
            if d["steps"]:
                d["steps"][-1]["screenshot"] = last["screenshot"]
        return d, 200

    @app.delete("/api/computer-use/<task_id>")
    def cu_cancel(task_id: str) -> tuple[dict, int]:
        """Cancel a running computer use task. ``?purge=1`` also removes it from the list."""
        if request.args.get("purge", "").lower() in ("1", "true", "yes"):
            if cu_mgr.purge(task_id, user_id=_uid()):
                return {"status": "deleted", "purged": True}, 200
            return {"error": "task not found"}, 404
        if cu_mgr.cancel(task_id, user_id=_uid()):
            return {"status": "cancelled"}, 200
        return {"error": "task not found"}, 404

    @app.post("/api/computer-use/<task_id>/confirm")
    def cu_confirm(task_id: str) -> tuple[dict, int]:
        """Approve or deny a pending confirmation gate."""
        payload = request.get_json(silent=True) or {}
        approved = bool(payload.get("approved", False))
        if cu_mgr.confirm(task_id, approved, user_id=_uid()):
            task = cu_mgr.get(task_id)
            body = task.to_dict(include_screenshots=False) if task else {}
            return {
                **body,
                "status": "approved" if approved else "denied",
                "task_status": body.get("status"),
                "task": body,
            }, 200
        return {"error": "task not found or not awaiting confirmation"}, 404

    # ── Google integration endpoints ──────────────────────────────────────

    @app.get("/api/google/diagnose")
    def google_diagnose() -> tuple[dict, int]:
        """Run a real Calendar call and report each step, including Google's raw error.

        Never returns tokens. Meant for the Settings "Test connection" button.
        """
        uid = _uid()
        steps: list[dict] = []

        def add(name: str, ok: bool, detail: str = "") -> bool:
            steps.append({"step": name, "ok": ok, "detail": detail})
            return ok

        if uid is None:
            add("Signed in", False, "No logged-in user.")
            return {"ok": False, "steps": steps}, 200
        if _google_svc is None:
            add("Server configured", False, "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set on the server.")
            return {"ok": False, "steps": steps}, 200
        store = _google_svc.token_store
        if not add("Token stored", store.has_tokens(uid), "" if store.has_tokens(uid) else "No Google token for this user. Connect Google first."):
            return {"ok": False, "steps": steps}, 200
        creds = store.get_credentials(uid, _google_client_id_oauth, _google_client_secret)
        if not add(
            "Access token valid / refreshed",
            creds is not None,
            "" if creds is not None else (store.last_refresh_error.get(uid) or "Refresh failed."),
        ):
            return {"ok": False, "steps": steps}, 200
        add("Scopes granted", True, ", ".join(s.rsplit("/", 1)[-1] for s in (creds.scopes or [])) or "none recorded")
        try:
            from googleapiclient.discovery import build as _gbuild
            svc = _gbuild("calendar", "v3", credentials=creds, cache_discovery=False)
            cals = svc.calendarList().list(maxResults=5).execute().get("items", [])
            add("Calendar API reachable", True, f"{len(cals)} calendar(s) visible")
        except Exception as exc:
            detail = f"{type(exc).__name__}: {exc}"
            content = getattr(exc, "content", None)
            if content:
                try:
                    detail += " | " + (content.decode() if isinstance(content, bytes) else str(content))[:600]
                except Exception:
                    pass
            add("Calendar API reachable", False, detail)
            return {"ok": False, "steps": steps}, 200
        events = _google_svc.calendar.list_events(uid)
        if isinstance(events, str):
            add("List today's events", False, events)
            return {"ok": False, "steps": steps}, 200
        add("List today's events", True, f"{len(events)} upcoming event(s) in the next 7 days")
        return {"ok": True, "steps": steps}, 200

    @app.get("/api/google/status")
    def google_status() -> tuple[dict, int]:
        uid = _uid()
        if uid is None or _google_svc is None:
            return {"connected": False, "gmail": False, "calendar": False, "drive": False}, 200
        creds = _google_svc.token_store.get_credentials(uid, _google_client_id_oauth, _google_client_secret)
        if creds is None:
            return {"connected": False, "gmail": False, "calendar": False, "drive": False}, 200
        granted = set(creds.scopes or [])
        gmail = any("gmail" in s for s in granted)
        calendar = any("calendar" in s for s in granted)
        drive = any("drive" in s for s in granted)
        contacts = any("contacts" in s for s in granted)
        # The connected account can differ from the SAKHA login, so report the
        # email captured at OAuth time and only ask Google if it's missing.
        email = _google_svc.token_store.get_connected_email(uid)
        if not email:
            try:
                import requests as _req
                r = _req.get(
                    "https://www.googleapis.com/oauth2/v3/userinfo",
                    headers={"Authorization": f"Bearer {creds.token}"},
                    timeout=5,
                )
                if r.ok:
                    info = r.json()
                    email = info.get("email")
                    if email:
                        _google_svc.token_store.store_connected_email(uid, email, info.get("name") or None)
            except Exception:
                pass
        return {"connected": True, "gmail": gmail, "calendar": calendar, "drive": drive, "contacts": contacts, "email": email}, 200

    @app.get("/api/google/connect")
    def google_connect() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "Must be logged in to connect Google"}, 401
        try:
            from google_auth_oauthlib.flow import Flow
            flow = Flow.from_client_config(
                {"web": {
                    "client_id": _google_client_id_oauth,
                    "client_secret": _google_client_secret,
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "redirect_uris": [f"{_backend_url}/api/google/callback"],
                }},
                scopes=_GOOGLE_SCOPES,
            )
            flow.redirect_uri = f"{_backend_url}/api/google/callback"
            state = _secrets_mod.token_urlsafe(24)
            # Generate PKCE pair so the callback's token exchange succeeds
            import hashlib as _hl, base64 as _b64
            _raw = _secrets_mod.token_bytes(32)
            code_verifier = _b64.urlsafe_b64encode(_raw).rstrip(b"=").decode()
            code_challenge = _b64.urlsafe_b64encode(
                _hl.sha256(code_verifier.encode()).digest()
            ).rstrip(b"=").decode()
            _oauth_states[state] = (uid, _time_mod.time() + 600, code_verifier)
            auth_url, _ = flow.authorization_url(
                access_type="offline",
                prompt="consent",
                state=state,
                code_challenge=code_challenge,
                code_challenge_method="S256",
            )
            return {"url": auth_url}, 200
        except Exception as exc:
            logger.error("Google connect error: %s", exc)
            return {"error": str(exc)}, 500

    @app.get("/api/google/callback")
    def google_callback():
        from flask import redirect as flask_redirect
        code = request.args.get("code")
        state = request.args.get("state")
        error = request.args.get("error")

        if error:
            return flask_redirect(f"{_frontend_url}/chat?google=error&reason={error}")

        if not code or not state or state not in _oauth_states:
            return flask_redirect(f"{_frontend_url}/chat?google=error&reason=invalid_state")

        state_entry = _oauth_states.pop(state)
        uid, expiry = state_entry[0], state_entry[1]
        code_verifier = state_entry[2] if len(state_entry) > 2 else None
        if _time_mod.time() > expiry:
            return flask_redirect(f"{_frontend_url}/chat?google=error&reason=state_expired")

        try:
            import os as _os
            # Allow user to approve a subset of requested scopes (e.g. skip Drive)
            _os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")
            from google_auth_oauthlib.flow import Flow
            flow = Flow.from_client_config(
                {"web": {
                    "client_id": _google_client_id_oauth,
                    "client_secret": _google_client_secret,
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "redirect_uris": [f"{_backend_url}/api/google/callback"],
                }},
                scopes=_GOOGLE_SCOPES,
            )
            flow.redirect_uri = f"{_backend_url}/api/google/callback"
            fetch_kwargs: dict = {"code": code}
            if code_verifier:
                fetch_kwargs["code_verifier"] = code_verifier
            flow.fetch_token(**fetch_kwargs)
            creds = flow.credentials
            expiry_iso = creds.expiry.isoformat() if creds.expiry else None
            # Fetch the Google account email once at OAuth time and cache it
            _google_email: Optional[str] = None
            _google_name: Optional[str] = None
            try:
                import requests as _req2
                _r = _req2.get(
                    "https://www.googleapis.com/oauth2/v3/userinfo",
                    headers={"Authorization": f"Bearer {creds.token}"},
                    timeout=5,
                )
                if _r.ok:
                    _info2 = _r.json()
                    _google_email = _info2.get("email")
                    _google_name = _info2.get("name")
            except Exception:
                pass
            _google_svc.token_store.save(
                user_id=uid,
                access_token=creds.token,
                refresh_token=creds.refresh_token or "",
                token_expiry=expiry_iso,
                scopes=list(creds.scopes or _GOOGLE_SCOPES),
                connected_email=_google_email,
            )
            if _google_email:
                _google_svc.token_store.store_connected_email(uid, _google_email, _google_name or None)
            logger.info("Google OAuth tokens stored for user %s (account: %s / %s)", uid, _google_email or "unknown", _google_name or "")
            return flask_redirect(f"{_frontend_url}/chat?google=connected")
        except Exception as exc:
            logger.error("Google callback error: %s", exc)
            return flask_redirect(f"{_frontend_url}/chat?google=error&reason={str(exc)[:100]}")

    @app.delete("/api/google/disconnect")
    def google_disconnect() -> tuple[dict, int]:
        uid = _uid()
        if uid is None:
            return {"error": "Must be logged in"}, 401
        if _google_svc:
            _google_svc.token_store.delete(uid)
        return {"disconnected": True}, 200

    # ── Spotify integration ───────────────────────────────────────────────

    @app.get("/api/spotify/status")
    def spotify_status() -> tuple[dict, int]:
        spotify = _spotify_for_request()
        status = spotify.status()
        current = None
        if status["connected"]:
            try:
                current = spotify.current_track()
            except Exception:
                pass
        track = None
        if status["connected"]:
            try:
                track = spotify.current_track_info()
            except Exception:
                pass
        return {**status, "current_track": current, "track": track, "account": {"connected": bool(status["connected"])}}, 200

    @app.get("/api/spotify/connect")
    def spotify_connect():
        from flask import redirect as _flask_redirect
        if not _spotify_svc.configured:
            return {"error": "Spotify not configured (set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET)"}, 503
        state = _secrets_mod.token_urlsafe(24)
        # Remember who started the flow; the callback has no auth header.
        _spotify_oauth_states[state] = (_time_mod.time() + 600, _uid())
        redirect_uri = f"{_backend_url}/api/spotify/callback"
        try:
            auth_url = _spotify_svc.get_auth_url(redirect_uri=redirect_uri, state=state)
            wants_json = (request.args.get("format") == "json"
                          or "application/json" in request.headers.get("Accept", ""))
            if wants_json:
                return {"url": auth_url}, 200
            return _flask_redirect(auth_url)
        except Exception as exc:
            return {"error": str(exc)}, 500

    @app.get("/api/spotify/callback")
    def spotify_callback():
        from flask import redirect as _flask_redirect
        code = request.args.get("code")
        state = request.args.get("state", "")
        error = request.args.get("error")
        if error:
            return _flask_redirect(f"{_frontend_url}/settings?spotify=error&reason={error}")
        if not code or state not in _spotify_oauth_states:
            return _flask_redirect(f"{_frontend_url}/settings?spotify=error&reason=invalid_state")
        expiry, state_uid = _spotify_oauth_states.pop(state)
        if _time_mod.time() > expiry:
            return _flask_redirect(f"{_frontend_url}/settings?spotify=error&reason=state_expired")
        redirect_uri = f"{_backend_url}/api/spotify/callback"
        ok = _spotify_svc.for_user(state_uid).exchange_code(code=code, redirect_uri=redirect_uri)
        if ok:
            return _flask_redirect(f"{_frontend_url}/settings?spotify=connected")
        return _flask_redirect(f"{_frontend_url}/settings?spotify=error&reason=token_exchange_failed")

    @app.delete("/api/spotify/disconnect")
    def spotify_disconnect() -> tuple[dict, int]:
        _spotify_for_request().disconnect()
        return {"disconnected": True}, 200

    @app.get("/api/twilio/status")
    def twilio_status() -> tuple[dict, int]:
        """Whether the *current user* has Twilio set up (never returns secrets).
        Signed-in users are judged only on their own saved credentials; the
        server environment is used only when auth is disabled."""
        uid = _uid()
        if uid:
            sid = str(settings.get("twilio_account_sid", "", user_id=uid)).strip()
            token = str(settings.get("twilio_auth_token", "", user_id=uid)).strip()
            sms_from = str(settings.get("twilio_sms_from", "", user_id=uid)).strip()
        else:
            sid = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
            token = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
            sms_from = os.getenv("TWILIO_SMS_FROM", "").strip()
        have = bool(sid and token)
        return {"configured": have, "sms": have and bool(sms_from), "whatsapp": have,
                "account_sid_hint": (sid[:4] + "…" + sid[-4:]) if len(sid) > 8 else ""}, 200

    # ── Home Assistant integration ────────────────────────────────────────

    @app.get("/api/ha/status")
    def ha_status() -> tuple[dict, int]:
        return _ha_for_request().status(), 200

    @app.get("/api/ha/devices")
    def ha_devices() -> tuple[dict, int]:
        domain = request.args.get("domain") or None
        states = _ha_for_request().get_states(domain=domain)
        devices = [
            {
                "entity_id": s["entity_id"],
                "name": s.get("attributes", {}).get("friendly_name") or s["entity_id"],
                "state": s.get("state"),
                "domain": s["entity_id"].split(".")[0],
                "id": s["entity_id"],
            }
            for s in states
        ]
        return {"devices": devices}, 200

    # ── Gmail REST endpoints ──────────────────────────────────────────────

    @app.get("/api/gmail/messages")
    def gmail_list_messages() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        query = request.args.get("q", "")
        try:
            max_results = int(request.args.get("limit", 10))
        except ValueError:
            max_results = 10
        result = _google_svc.gmail.list_messages(uid, query=query, max_results=max_results)
        if isinstance(result, str):
            return {"error": result}, 400
        return {"messages": result}, 200

    @app.get("/api/gmail/messages/<message_id>")
    def gmail_get_message(message_id: str) -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        result = _google_svc.gmail.get_message(uid, message_id)
        if isinstance(result, str):
            return {"error": result}, 400
        return {"message": result}, 200

    @app.post("/api/gmail/send")
    def gmail_send_message() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        payload = request.get_json(silent=True) or {}
        to = (payload.get("to") or "").strip()
        subject = (payload.get("subject") or "").strip()
        body = (payload.get("body") or "").strip()
        if not to or not subject or not body:
            return {"error": "to, subject, and body are required"}, 400
        result = _google_svc.gmail.send_message(uid, to=to, subject=subject, body=body)
        if isinstance(result, str):
            return {"error": result}, 400
        return result, 200

    # ── Calendar REST endpoints ───────────────────────────────────────────

    @app.get("/api/calendar/events")
    def calendar_list_events() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        time_min = request.args.get("time_min")
        time_max = request.args.get("time_max")
        try:
            max_results = int(request.args.get("limit", 10))
        except ValueError:
            max_results = 10
        result = _google_svc.calendar.list_events(uid, time_min=time_min, time_max=time_max, max_results=max_results)
        if isinstance(result, str):
            return {"error": result}, 400
        return {"events": result}, 200

    @app.post("/api/calendar/events")
    def calendar_create_event() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        payload = request.get_json(silent=True) or {}
        title = (payload.get("title") or "").strip()
        start = (payload.get("start") or "").strip()
        end = (payload.get("end") or "").strip()
        if not title or not start or not end:
            return {"error": "title, start, and end are required"}, 400
        result = _google_svc.calendar.create_event(
            uid, title=title, start=start, end=end,
            description=payload.get("description", ""),
            location=payload.get("location", ""),
            attendees=payload.get("attendees", []),
        )
        if isinstance(result, str):
            return {"error": result}, 400
        return result, 201

    @app.patch("/api/calendar/events/<event_id>")
    def calendar_update_event(event_id: str) -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        payload = request.get_json(silent=True) or {}
        result = _google_svc.calendar.update_event(
            uid, event_id=event_id,
            title=payload.get("title"),
            start=payload.get("start"),
            end=payload.get("end"),
            description=payload.get("description"),
            location=payload.get("location"),
            attendees=payload.get("attendees"),
        )
        if isinstance(result, str):
            return {"error": result}, 400
        return result, 200

    @app.delete("/api/calendar/events/<event_id>")
    def calendar_delete_event(event_id: str) -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        result = _google_svc.calendar.delete_event(uid, event_id)
        if isinstance(result, str):
            return {"error": result}, 400
        return {"deleted": True}, 200

    # ── Drive REST endpoints ──────────────────────────────────────────────

    @app.get("/api/drive/files")
    def drive_list_files() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        query = request.args.get("q", "")
        try:
            max_results = int(request.args.get("limit", 20))
        except ValueError:
            max_results = 20
        result = _google_svc.drive.list_files(uid, query=query, max_results=max_results)
        if isinstance(result, str):
            return {"error": result}, 400
        return {"files": result}, 200

    @app.post("/api/drive/files")
    def drive_create_file() -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        payload = request.get_json(silent=True) or {}
        name = (payload.get("name") or "").strip()
        if not name:
            return {"error": "name is required"}, 400
        result = _google_svc.drive.create_file(uid, name=name, content=payload.get("content", ""))
        if isinstance(result, str):
            return {"error": result}, 400
        return result, 201

    @app.patch("/api/drive/files/<file_id>")
    def drive_update_file(file_id: str) -> tuple[dict, int]:
        if _google_svc is None:
            return {"error": "Google integration not configured"}, 503
        uid = _uid()
        if uid is None:
            return {"error": "unauthorized"}, 401
        payload = request.get_json(silent=True) or {}
        if "name" in payload:
            result = _google_svc.drive.rename_file(uid, file_id, payload["name"])
        elif "folder_id" in payload:
            result = _google_svc.drive.move_file(uid, file_id, payload["folder_id"])
        else:
            return {"error": "Provide 'name' to rename or 'folder_id' to move"}, 400
        if isinstance(result, str):
            return {"error": result}, 400
        return result, 200

    # ── Cross-device sync status ─────────────────────────────────────────
    # Lightweight endpoint: returns the latest modification timestamp for
    # each data type so clients can decide whether to re-fetch.

    _sync_modified: dict[str, str] = {}

    def _touch_sync(key: str) -> None:
        _sync_modified[key] = datetime.now(timezone.utc).isoformat()

    @app.get("/api/sync/status")
    def sync_status() -> tuple[dict, int]:
        """Return last-modified ISO timestamps for each data category.

        Clients poll this every 30–60 s and re-fetch a collection only when
        its timestamp is newer than what they last saw.
        """
        # Derive a live timestamp from DB row counts as a fallback when nothing
        # has been mutated in this process lifetime (e.g. after a cold restart).
        def _notes_ts() -> str:
            try:
                with notes._connect() as conn:
                    row = conn.execute("SELECT MAX(updated_at) FROM notes").fetchone()
                    return row[0] or datetime.now(timezone.utc).isoformat()
            except Exception:
                return _sync_modified.get("notes", datetime.now(timezone.utc).isoformat())

        def _reminders_ts() -> str:
            try:
                with reminders._connect() as conn:
                    row = conn.execute("SELECT MAX(created_at) FROM reminders").fetchone()
                    return row[0] or datetime.now(timezone.utc).isoformat()
            except Exception:
                return _sync_modified.get("reminders", datetime.now(timezone.utc).isoformat())

        return {
            "notes": _sync_modified.get("notes") or _notes_ts(),
            "reminders": _sync_modified.get("reminders") or _reminders_ts(),
            "memory": _sync_modified.get("memory", ""),
        }, 200

    # Patch notes and reminders write routes to call _touch_sync so the
    # /api/sync/status timestamp advances on any mutation.
    _orig_dashboard_notes = app.view_functions.get("dashboard_notes")
    if _orig_dashboard_notes:
        def _patched_notes(*a, **kw):
            resp = _orig_dashboard_notes(*a, **kw)
            if request.method in ("POST", "DELETE"):
                _touch_sync("notes")
            return resp
        _patched_notes.__name__ = "dashboard_notes"
        app.view_functions["dashboard_notes"] = _patched_notes

    # ── push notifications ────────────────────────────────────────────────

    @app.post("/api/push/register")
    def push_register() -> tuple[dict, int]:
        uid = _uid()
        payload = request.get_json(silent=True) or {}
        platform = (payload.get("platform") or "").strip()
        if platform == "web":
            platform = "webpush"
        subscription = payload.get("subscription")
        if subscription is None and isinstance(payload.get("endpoint"), str):
            subscription = {k: payload[k] for k in ("endpoint", "keys", "expirationTime") if k in payload}
        token = (payload.get("token") or "").strip()
        if not token and isinstance(subscription, dict):
            token = str(subscription.get("endpoint") or "").strip()
        if not token or platform not in ("fcm", "webpush"):
            return {"error": "token and platform ('fcm' or 'webpush') required"}, 400
        sub_str = subscription if isinstance(subscription, str) else (
            __import__("json").dumps(subscription) if subscription else None
        )
        entry = push_store.register(uid or "anonymous", token, platform, sub_str)
        return {"registered": True, "id": entry["id"]}, 200

    @app.delete("/api/push/unregister")
    def push_unregister() -> tuple[dict, int]:
        uid = _uid()
        payload = request.get_json(silent=True) or {}
        token = (payload.get("token") or payload.get("endpoint") or "").strip()
        if not token:
            sub = payload.get("subscription")
            if isinstance(sub, dict):
                token = str(sub.get("endpoint") or "").strip()
        if token:
            push_store.unregister(token, user_id=uid)
            return {"unregistered": True}, 200
        removed = push_store.unregister_all_for_user(uid or "anonymous")
        return {"unregistered": True, "removed": removed}, 200

    @app.get("/api/push/vapid-public-key")
    def push_vapid_key() -> tuple[dict, int]:
        key = push_service.vapid_public_key
        if not key:
            return {"error": "VAPID not configured"}, 503
        return {"publicKey": key}, 200

    # Start self-ping keepalive if BACKEND_URL is set (prevents idle shutdown on free tiers)
    # NB: do not reuse the name `_backend_url` here. It is the OAuth callback base
    # used by the route handlers above (closure), and rebinding it to "" when
    # BACKEND_URL is unset made Google reject redirect_uri=/api/google/callback.
    _keepalive_url = os.getenv("BACKEND_URL", "").strip()
    if _keepalive_url:
        _start_keepalive(_keepalive_url)

    return app


def _start_keepalive(base_url: str, interval: int = 600) -> None:
    """Ping /api/health every `interval` seconds so the dyno never idles."""
    import urllib.request as _req

    def _ping() -> None:
        import time as _time
        _time.sleep(60)  # let the server finish starting before first ping
        url = base_url.rstrip("/") + "/api/health"
        while True:
            try:
                _req.urlopen(url, timeout=10)  # noqa: S310
            except Exception:
                pass
            _time.sleep(interval)

    threading.Thread(target=_ping, daemon=True, name="keepalive").start()


def _start_reminder_poller(reminders_store: RemindersStore, interval: int = 30, push_service=None) -> None:
    """Background thread: marks due reminders as fired every `interval` seconds."""
    def _poll() -> None:
        while True:
            time.sleep(interval)
            try:
                for r in reminders_store.list_due():
                    reminders_store.mark_fired(r["id"])
                    logger.info("Reminder fired: %s", r["text"])
                    if push_service and r.get("user_id"):
                        push_service.notify_user(
                            r["user_id"],
                            "Reminder",
                            r["text"],
                        )
            except Exception:
                logger.exception("Reminder poller error")

    threading.Thread(target=_poll, daemon=True, name="reminder-poller").start()


def _person_to_dict(person, namespace: str = "") -> dict:
    if person.primary_image_path:
        ns_param = f"&ns={urllib.parse.quote(namespace)}" if namespace else ""
        from jarvis.core import signing as _sg
        signed = _sg.sign("face", namespace, person.name) if namespace else None
        sig_param = f"&exp={signed['exp']}&sig={signed['sig']}" if signed else ""
        image_url = f"/api/face/image?name={urllib.parse.quote(person.name)}{ns_param}{sig_param}"
        _public_backend = os.getenv("BACKEND_URL", "").rstrip("/")
        if _public_backend:
            image_url = _public_backend + image_url
    else:
        image_url = None
    return {
        "name": person.name,
        "age": person.age,
        "gender": person.gender,
        "profession": person.profession,
        "role": person.profession or "",
        "organization": (person.additional_data or {}).get("organization") or "",
        "image_path": person.primary_image_path,
        "image_url": image_url,
        "additional_data": person.additional_data,
    }


from contextlib import contextmanager  # noqa: E402  (kept near its consumer)


@contextmanager
def _saved_upload(file_storage, suffix: str = ""):
    """Save a Flask upload to a temp file and yield the path. Cleans up on exit."""
    name = secure_filename(file_storage.filename or "")
    if not suffix:
        suffix = Path(name).suffix or ".bin"
    fd, tmp_path = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    try:
        file_storage.save(tmp_path)
        yield tmp_path
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def main() -> None:
    args = _parse_args()
    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    load_dotenv(override=True)
    app = create_app()
    app.run(host=args.host, port=args.port, debug=args.debug)


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="jarvis-web")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=5050)
    p.add_argument("--debug", action="store_true")
    p.add_argument("--log-level", default="INFO")
    return p.parse_args()


if __name__ == "__main__":
    main()
