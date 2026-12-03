"""The orb's mind: a short read of the home from the AI (or rules when no AI is set up).

Pure Python. ``context`` packs the live state into a compact prompt, ``parse`` reads the model's
JSON back, and ``fallback`` gives a rule-based answer of the same shape.
"""

from __future__ import annotations

from datetime import datetime
import json
import re
from typing import Any

MOODS = ("thriving", "happy", "calm", "tired", "worried")

SYSTEM = (
    "You are Domu, the calm, warm mind of a smart home in Sydney with solar, a home battery and an EV. "
    "Read the state and answer ONLY with JSON: "
    '{"mood": one of thriving|happy|calm|tired|worried, "headline": max 7 words, '
    '"insight": 1-2 short sentences with the single most useful thing right now (numbers, times), '
    '"actions": up to 3 of {"label": max 6 words, "why": max 10 words}}. '
    "Prefer energy timing (cheap window, solar, battery, EV), then comfort, then devices. "
    "Never invent numbers. Plain English, no emoji."
)


def _f(v: Any, nd: int = 0) -> str:
    try:
        return f"{float(v):.{nd}f}"
    except (TypeError, ValueError):
        return "?"


def context(snap: dict[str, Any], live: dict[str, float], alerts: list[dict[str, Any]], now: datetime, *,
            vibe: dict[str, Any] | None = None, names: dict[str, str] | None = None, extra: list[str] | None = None) -> str:
    n = names or {}
    bat, ev = n.get("battery") or "Home battery", n.get("ev") or "EV"
    rt = (snap.get("battery_runtime") or {}).get("hours")
    lines = [
        f"Time {now:%a %H:%M}. Tariff {snap.get('period') or '?'} {_f(snap.get('import_rate'), 1)}c buy, "
        f"{_f(snap.get('feed_in_rate'), 1)}c sell; cheap window {snap.get('shoulder_window') or '?'}.",
        f"Now kW: solar {_f(live.get('pv'), 1)}, grid {_f(live.get('grid'), 1)} (+import), "
        f"battery {_f(live.get('batt'), 1)} (+charging), house {_f(live.get('load'), 1)}, EV {_f(live.get('ev'), 1)}.",
        f"{bat} {_f(snap.get('battery_soc'))}%" + (f" (lasts ~{_f(rt, 1)} h)" if rt else "")
        + f"; {ev} {_f(snap.get('ev_soc'))}%{' plugged in' if snap.get('ev_plugged') else ''}.",
        f"Solar forecast today {_f(snap.get('pv_today'))} kWh, tomorrow {_f(snap.get('pv_tomorrow'))} kWh.",
    ]
    if alerts:
        lines.append("Alerts: " + "; ".join(f"{a['title']} ({a.get('advice', '')[:90]})" for a in alerts[:4]))
    if vibe:
        lines.append(f"Vibe {vibe.get('label')} {vibe.get('score')}/100: {', '.join(vibe.get('parts') or [])}.")
    lines += [e for e in (extra or []) if e][:4]
    return "\n".join(lines)[:1500]


def parse(text: str) -> dict[str, Any] | None:
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except ValueError:
        return None
    if not isinstance(d, dict) or not d.get("headline"):
        return None
    acts = [a for a in (d.get("actions") or []) if isinstance(a, dict) and a.get("label")][:3]
    return {"mood": d.get("mood") if d.get("mood") in MOODS else "calm",
            "headline": str(d["headline"])[:60], "insight": str(d.get("insight") or "")[:300],
            "actions": [{"label": str(a["label"])[:50], "why": str(a.get("why") or "")[:80]} for a in acts]}


def fallback(snap: dict[str, Any], alerts: list[dict[str, Any]], vibe: dict[str, Any] | None, now: datetime) -> dict[str, Any]:
    score = (vibe or {}).get("score")
    mood = ("thriving" if score >= 85 else "happy" if score >= 70 else "calm" if score >= 50 else "tired" if score >= 30
            else "worried") if isinstance(score, (int, float)) else "calm"
    if alerts:
        a = alerts[0]
        return {"mood": "worried" if a["level"] == "warn" and mood in ("tired", "worried") and len(alerts) > 2 else
                ("tired" if a["level"] == "warn" else mood),
                "headline": a["title"], "insight": a.get("advice", ""),
                "actions": [{"label": x["title"], "why": x.get("text", "")[:80]} for x in alerts[1:3]], "source": "rules"}
    window = snap.get("shoulder_window") or "the cheap window"
    tip = (f"Cheap power now until {window.split(' to ')[-1]}: run the big loads." if snap.get("period") == "shoulder"
           else f"Next cheap power {window}. Solar tomorrow {_f(snap.get('pv_tomorrow'))} kWh.")
    return {"mood": mood, "headline": (vibe or {}).get("label") or "All calm", "insight": tip,
            "actions": [{"label": "Run loads in the cheap window", "why": window}], "source": "rules"}
