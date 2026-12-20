"""Fetch this week's economic calendar (free Forex Factory weekly feed) and keep a history.

Runs in GitHub Actions every hour. Writes:
  news/thisweek.json  - this week's events (USD all impacts + other countries High only)
  news/history.json   - every event seen so far, newest data wins, about 400 days kept
The app reads both files from the same site, so the browser needs no proxy.
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
OUT = os.path.join(os.path.dirname(__file__), "..", "news")
KEEP_DAYS = 400


def keep(e):
    if e.get("impact") in ("Holiday", "Non-Economic"):
        return False
    return e.get("country") == "USD" or e.get("impact") == "High"


def clean(e):
    d = datetime.fromisoformat(e["date"])
    out = {
        "t": int(d.timestamp()),
        "title": e.get("title", ""),
        "country": e.get("country", ""),
        "impact": e.get("impact", ""),
        "forecast": e.get("forecast", ""),
        "previous": e.get("previous", ""),
    }
    if e.get("actual"):
        out["actual"] = e["actual"]
    return out


def load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def main():
    req = urllib.request.Request(URL, headers={"User-Agent": "snr-gold-news/1.0"})
    raw = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = json.load(r)
            break
        except Exception as exc:  # network or rate limit: try again a bit later
            print("fetch failed:", exc, file=sys.stderr)
            time.sleep(20 * (attempt + 1))
    if not isinstance(raw, list):
        print("no data, nothing changed")
        return
    week = sorted((clean(e) for e in raw if keep(e)), key=lambda x: (x["t"], x["title"]))
    os.makedirs(OUT, exist_ok=True)
    hist_path = os.path.join(OUT, "history.json")
    hist = load(hist_path, {"events": []})
    by_key = {(e["country"], e["title"], e["t"]): e for e in hist.get("events", [])}
    for e in week:
        old = by_key.get((e["country"], e["title"], e["t"]), {})
        if old.get("actual") and not e.get("actual"):
            e["actual"] = old["actual"]
        by_key[(e["country"], e["title"], e["t"])] = e
    cut = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).timestamp()
    events = sorted((e for e in by_key.values() if e["t"] >= cut), key=lambda x: (x["t"], x["title"]))
    write(os.path.join(OUT, "thisweek.json"), {"source": "Forex Factory weekly calendar", "events": week})
    write(hist_path, {"source": "Forex Factory weekly calendar, saved every hour", "events": events})
    print(len(week), "this week,", len(events), "in history")


def write(path, data):
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if os.path.exists(path):
        old = load(path, None)
        if old is not None and {k: v for k, v in old.items() if k != "updated"} == data:
            return
    data = dict(data, updated=int(time.time()))
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
