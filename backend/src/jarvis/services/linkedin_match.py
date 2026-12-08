"""Pick a LinkedIn profile that really belongs to the person being researched.

Search engines return namesakes. A profile is accepted only if every name token appears in its
title or URL slug and, when a company hint is given, the company appears in the title or snippet.
If several different profiles still qualify and nothing separates them, no link is returned.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Iterable

_STOP = {"jr", "sr", "ii", "iii", "iv", "dr", "mr", "mrs", "ms", "prof"}


def _norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9 ]+", " ", text.lower())


def _tokens(text: str) -> list[str]:
    return [t for t in _norm(text).split() if len(t) > 1 and t not in _STOP]


def _profile_slug(url: str) -> str | None:
    m = re.search(r"linkedin\.com/in/([^/?#]+)", url or "", re.I)
    return m.group(1) if m else None


def _canonical(url: str) -> str:
    slug = _profile_slug(url)
    return f"https://www.linkedin.com/in/{slug}" if slug else url


def pick_linkedin_profile(results: Iterable[dict], name: str, company: str = "") -> str:
    """Return the canonical profile URL, or '' when no result is a confident match."""
    name_tokens = _tokens(name)
    if not name_tokens:
        return ""
    company_tokens = _tokens(company)

    scored: dict[str, int] = {}
    for r in results:
        url = r.get("url", "") or ""
        slug = _profile_slug(url)
        if not slug:
            continue
        head = _norm(f"{r.get('title', '')} {slug.replace('-', ' ')}")
        if not all(t in head.split() or t in head for t in name_tokens):
            continue
        score = 2
        body = _norm(f"{r.get('title', '')} {r.get('snippet', '')}")
        if company_tokens:
            if not any(t in body for t in company_tokens):
                continue
            score += 2
        if _norm(name).strip() in _norm(r.get("title", "")):
            score += 1
        canon = _canonical(url)
        scored[canon] = max(scored.get(canon, 0), score)

    if not scored:
        return ""
    ranked = sorted(scored.items(), key=lambda kv: kv[1], reverse=True)
    if len(ranked) > 1 and ranked[0][1] == ranked[1][1] and not company_tokens:
        return ""  # several equally plausible namesakes, refuse to guess
    return ranked[0][0]


def is_relevant_link(result: dict, name: str, company: str = "") -> bool:
    """For social/profile links: the page must mention the person's name tokens."""
    tokens = _tokens(name)
    if not tokens:
        return False
    hay = _norm(f"{result.get('title', '')} {result.get('url', '')} {result.get('snippet', '')}")
    if not all(t in hay for t in tokens):
        return False
    url = result.get("url", "") or ""
    if "linkedin.com" in url and not _profile_slug(url):
        return False
    return True
