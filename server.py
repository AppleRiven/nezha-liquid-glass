#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Nezha Liquid Glass — theme server & API proxy.

Serves the Liquid Glass frontend (index/detail/app/detail.js + assets) and
proxies/enriches the Nezha monitoring API (server list, service latency,
traffic snapshots). All runtime behavior is driven by `.env` — see
`.env.example` for the full list of options.

Endpoints
---------
GET /                       -> index.html  (template-rendered)
GET /instance/<id|uuid>     -> detail.html (template-rendered)
GET /app.css /app.js /detail.js /assets/* -> static theme files
GET /api/servers[/<id>]     -> enriched server list (with billing note fields)
GET /api/service            -> aggregated service latency summary
GET /api/lat-cells          -> 24h per-server latency grid (55s cache)
GET /api/server-service/<id>?period=1d|7d|30d -> uptime monitor series
GET /api/traffic/<id>       -> traffic stats (total / h24 / h7d / month)

Traffic snapshots are taken by this process every 10 minutes (plus a 1h
daemon tick and on-demand on /api/servers and /api/traffic) and persisted
to TRAFFIC_DB so monthly usage can be derived from the cumulative counters.
"""
import json, os, time, urllib.request, datetime, threading
from urllib.parse import urlparse, parse_qs
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# --------------------------------------------------------------------------
# .env loading (no external dependencies)
# --------------------------------------------------------------------------
_ENV = {}
_env_file = ROOT / ".env"
if _env_file.is_file():
    for line in _env_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        _ENV[k.strip()] = v.strip()

def env(key, default=""):
    return _ENV.get(key, os.environ.get(key, default))

NEZHA_UPSTREAM = env("NezhaBaseUrl", "http://127.0.0.1:8008").rstrip("/")
TOKEN = ""
_auth = env("NezhaAuth", "")
if _auth.lower().startswith("bearer "):
    TOKEN = _auth[7:].strip()

PORT = int(env("PORT", "4123"))
HOSTNAME = env("HOSTNAME", "127.0.0.1")

SITE_TITLE = env("NEXT_PUBLIC_CustomTitle", "Server Status")
SITE_DESC = env("NEXT_PUBLIC_CustomDescription", "Server Observatory")
SITE_DASHBOARD = env("NEXT_PUBLIC_DashboardUrl", "/dashboard/").strip()
SITE_WALLPAPER = env("NEXT_PUBLIC_Wallpaper",
                     "https://picsum.photos/3840/2160.webp").strip()
SITE_FOOTER = env("NEXT_PUBLIC_Footer",
                  f"© {datetime.date.today().year} {SITE_TITLE} · Powered by Nezha")

TRAFFIC_DB = ROOT / env("TRAFFIC_DB", "traffic.db.json")
SNAPSHOT_INTERVAL = int(env("TRAFFIC_SNAPSHOT_SECONDS", "600"))
SNAPSHOT_RETENTION = int(env("TRAFFIC_RETENTION_DAYS", "45"))

_LC = {"ts": 0, "body": None}  # /api/lat-cells cache

# --------------------------------------------------------------------------
# HTML template rendering ({{TOKEN}} replacement, cached by mtime)
# --------------------------------------------------------------------------
_TEMPLATES = {"index.html": {}, "detail.html": {}}

def _tokens():
    dash = (f'<a href="{SITE_DASHBOARD}" title="管理后台">⚙</a>'
            if SITE_DASHBOARD else "")
    bg = {"enabled": bool(SITE_WALLPAPER)}
    if SITE_WALLPAPER:
        urls = [u.strip() for u in SITE_WALLPAPER.split(",") if u.strip()]
        bg.update({"provider": "custom", "urls": urls,
                   "rotateMinutes": int(env("NEXT_PUBLIC_WallpaperRotateMinutes", "10"))})
    cfg = {
        "title": SITE_TITLE,
        "desc": SITE_DESC,
        "background": bg,
    }
    return {
        "{{TITLE}}": SITE_TITLE,
        "{{DESC}}": SITE_DESC,
        "{{DASHBOARD_HTML}}": dash,
        "{{FOOTER}}": SITE_FOOTER,
        "{{CFG_JSON}}": json.dumps(cfg, ensure_ascii=False),
    }

def render_template(name):
    """Return rendered bytes for an HTML template, cached until mtime changes."""
    path = ROOT / name
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return b"not found"
    entry = _TEMPLATES.get(name, {})
    if entry.get("mtime") != mtime:
        html = path.read_text(encoding="utf-8")
        for tok, val in _tokens().items():
            html = html.replace(tok, val)
        entry["body"] = html.encode("utf-8")
        entry["mtime"] = mtime
    return entry["body"]

# --------------------------------------------------------------------------
# Traffic snapshots: 10-min points, 45-day retention, persisted to TRAFFIC_DB
# --------------------------------------------------------------------------
_TF = {"lock": threading.Lock(), "pts": []}

def _tf_load():
    try:
        if TRAFFIC_DB.is_file():
            raw = json.loads(TRAFFIC_DB.read_text())
            if isinstance(raw, list):
                _TF["pts"] = raw
    except Exception:
        _TF["pts"] = []

def _tf_save():
    try:
        TRAFFIC_DB.write_text(json.dumps(_TF["pts"]))
    except Exception:
        pass

_tf_load()

def traffic_snapshot():
    try:
        req = urllib.request.Request(NEZHA_UPSTREAM + "/api/v1/server",
                                     headers={"Authorization": "Bearer " + TOKEN})
        with urllib.request.urlopen(req, timeout=5) as r:
            raw = json.load(r)
        now = int(time.time())
        with _TF["lock"]:
            if _TF["pts"] and now - _TF["pts"][-1]["ts"] < SNAPSHOT_INTERVAL:
                return
            pt = {"ts": now, "s": {}}
            for s in raw.get("data", []):
                st = s.get("state") or {}
                pt["s"][str(s.get("id"))] = [
                    st.get("net_in_transfer", 0) or 0,
                    st.get("net_out_transfer", 0) or 0,
                ]
            _TF["pts"].append(pt)
            cutoff = now - SNAPSHOT_RETENTION * 86400
            _TF["pts"] = [p for p in _TF["pts"] if p["ts"] >= cutoff]
            _tf_save()
    except Exception:
        pass

def traffic_stats(sid):
    with _TF["lock"]:
        pts = list(_TF["pts"])
        key = str(sid)
        if not pts or key not in pts[-1]["s"]:
            return None
        cur = pts[-1]["s"][key]

        def delta(since_ts):
            base = next((p for p in pts if p["ts"] >= since_ts), None)
            if base is None or key not in base["s"]:
                return None
            b = base["s"][key]
            return [max(0, cur[0] - b[0]), max(0, cur[1] - b[1])]

        now = int(time.time())
        month_start = int(datetime.datetime.now().replace(
            day=1, hour=0, minute=0, second=0, microsecond=0).timestamp())
        return {
            "total_in": cur[0], "total_out": cur[1],
            "h24": delta(now - 86400), "h7d": delta(now - 7 * 86400),
            "month": delta(month_start), "points": len(pts),
            "since": pts[0]["ts"],
        }

def _tf_loop():
    while True:
        try:
            traffic_snapshot()
        except Exception:
            pass
        time.sleep(3600)

threading.Thread(target=_tf_loop, daemon=True).start()

# --------------------------------------------------------------------------
# HTTP handler
# --------------------------------------------------------------------------
def _upstream(path, timeout=8):
    req = urllib.request.Request(NEZHA_UPSTREAM + path,
                                 headers={"Authorization": "Bearer " + TOKEN})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)

class H(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def sendb(self, code, data, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        # Accept both legacy `/theme-api/*` (nginx-rewritten deployments)
        # and direct `/api/*` access, so the frontend works without a proxy.
        if path.startswith("/theme-api/"):
            path = "/api/" + path[len("/theme-api/"):]

        if path in ("/", "/index.html"):
            return self.sendb(200, render_template("index.html"),
                              "text/html; charset=utf-8")
        if path == "/app.css":
            return self.sendb(200, (ROOT / "app.css").read_bytes(),
                              "text/css; charset=utf-8")
        if path == "/app.js":
            return self.sendb(200, (ROOT / "app.js").read_bytes(),
                              "application/javascript; charset=utf-8")
        if path == "/detail.js":
            return self.sendb(200, (ROOT / "detail.js").read_bytes(),
                              "application/javascript; charset=utf-8")
        if path.startswith("/instance/"):
            return self.sendb(200, render_template("detail.html"),
                              "text/html; charset=utf-8")
        if path.startswith("/assets/"):
            rel = path.removeprefix("/assets/")
            f = (ROOT / "assets" / rel).resolve()
            if str(f).startswith(str((ROOT / "assets").resolve())) and f.is_file():
                ctype = ("image/svg+xml" if f.suffix == ".svg"
                         else "application/octet-stream")
                return self.sendb(200, f.read_bytes(), ctype)

        if path.startswith("/api/server-service/"):
            try:
                u = urlparse(self.path)
                ident = u.path.rstrip("/").rsplit("/", 1)[-1]
                period = parse_qs(u.query).get("period", ["1d"])[0]
                if period not in ("1d", "7d", "30d"):
                    period = "1d"
                if not ident.isdigit():
                    return self.sendb(400, json.dumps(
                        {"success": False, "error": "bad id"}).encode(),
                        "application/json")
                raw = _upstream("/api/v1/server/%s/service?period=%s"
                                % (ident, period))
                out = []
                for m in raw.get("data") or []:
                    out.append({
                        "id": m.get("monitor_id"),
                        "name": m.get("monitor_name", ""),
                        "display_index": m.get("display_index", 0),
                        "t": m.get("created_at") or [],
                        "d": m.get("avg_delay") or [],
                    })
                out.sort(key=lambda x: (-x["display_index"], x["id"] or 0))
                return self.sendb(200, json.dumps(
                    {"success": True, "period": period, "data": out},
                    ensure_ascii=False).encode(),
                    "application/json; charset=utf-8")
            except Exception:
                return self.sendb(502, json.dumps(
                    {"success": False, "error": "upstream unavailable"}).encode(),
                    "application/json")

        if path == "/api/lat-cells":
            try:
                now = time.time()
                if _LC["body"] and now - _LC["ts"] < 55:
                    return self.sendb(200, _LC["body"],
                                      "application/json; charset=utf-8")
                raw = _upstream("/api/v1/service")
                svcs = ((raw.get("data") or {}).get("services")) or {}
                sids = sorted(int(k) for k in svcs.keys())
                step = 3600000
                end = (int(now * 1000) // step + 1) * step
                start = end - 24 * step
                names = [svcs[str(sid)].get("service_name", str(sid))
                         for sid in sids]
                servers = {}
                for sid in sids:
                    h = _upstream("/api/v1/service/%d/history" % sid)
                    for sv in ((h.get("data") or {}).get("servers")) or []:
                        ent = servers.setdefault(
                            str(sv.get("server_id")),
                            {"ok": [0] * 24, "tot": [0] * 24,
                             "_s": [[0.0] * 24 for _ in sids],
                             "_c": [[0] * 24 for _ in sids]})
                        for pt in ((sv.get("stats") or {}).get("data_points")) or []:
                            ts = pt.get("ts", 0)
                            if ts < start or ts >= end:
                                continue
                            b = int((ts - start) // step)
                            ent["tot"][b] += 1
                            d = pt.get("delay", 0) or 0
                            if d > 0:
                                ent["ok"][b] += 1
                                ent["_s"][idx][b] += d
                                ent["_c"][idx][b] += 1
                for ent in servers.values():
                    ent["isp"] = [[round(s / c, 1) if c else 0
                                   for s, c in zip(ss, cc)]
                                  for ss, cc in zip(ent["_s"], ent["_c"])]
                    del ent["_s"]
                    del ent["_c"]
                body = json.dumps(
                    {"success": True, "start": start, "step": step,
                     "names": names, "servers": servers},
                    ensure_ascii=False).encode()
                _LC["ts"] = now
                _LC["body"] = body
                return self.sendb(200, body, "application/json; charset=utf-8")
            except Exception:
                return self.sendb(502, json.dumps(
                    {"success": False, "error": "upstream unavailable"}).encode(),
                    "application/json")

        if path.startswith("/api/traffic/"):
            try:
                sid = path.rstrip("/").rsplit("/", 1)[-1]
                if not sid.isdigit():
                    return self.sendb(400, json.dumps(
                        {"success": False, "error": "bad id"}).encode(),
                        "application/json")
                traffic_snapshot()
                st = traffic_stats(int(sid))
                if st is None:
                    return self.sendb(200, json.dumps(
                        {"success": True, "data": None,
                         "reason": "no snapshot yet"}).encode(),
                        "application/json; charset=utf-8")
                return self.sendb(200, json.dumps(
                    {"success": True, "data": st},
                    ensure_ascii=False).encode(),
                    "application/json; charset=utf-8")
            except Exception:
                return self.sendb(502, json.dumps(
                    {"success": False, "error": "upstream unavailable"}).encode(),
                    "application/json")

        if path == "/api/service":
            try:
                raw = _upstream("/api/v1/service")
                svcs = ((raw.get("data") or {}).get("services")) or {}
                out = []
                for sid, v in svcs.items():
                    tu, td = v.get("total_up", 0), v.get("total_down", 0)
                    out.append({
                        "id": int(sid), "name": v.get("service_name", ""),
                        "current_up": v.get("current_up", 0),
                        "current_down": v.get("current_down", 0),
                        "up_percent": round(tu / (tu + td) * 100, 2)
                        if tu + td else None,
                        "delay": v.get("delay") or [],
                        "up": v.get("up") or [],
                        "down": v.get("down") or [],
                    })
                out.sort(key=lambda x: x["id"])
                return self.sendb(200, json.dumps(
                    {"success": True, "data": out}, ensure_ascii=False).encode(),
                    "application/json; charset=utf-8")
            except Exception:
                return self.sendb(502, json.dumps(
                    {"success": False, "error": "upstream unavailable"}).encode(),
                    "application/json")

        if path == "/api/servers" or path.startswith("/api/servers/"):
            try:
                traffic_snapshot()
                raw = _upstream("/api/v1/server", timeout=5)
                out = []
                for s in raw.get("data", []):
                    h = s.get("host") or {}
                    st = s.get("state") or {}
                    last = s.get("last_active", 0)
                    if isinstance(last, str):
                        try:
                            last = datetime.datetime.fromisoformat(
                                last.replace("Z", "+00:00")).timestamp()
                        except ValueError:
                            last = 0
                    note = {}
                    try:
                        note = json.loads(s.get("public_note") or "{}")
                    except (ValueError, TypeError):
                        pass
                    billing = note.get("billingDataMod") or {}
                    end_date = billing.get("endDate") or ""
                    if end_date.startswith("0000-"):
                        end_date = ""
                    out.append({
                        "end_date": end_date,
                        "auto_renewal": billing.get("autoRenewal", ""),
                        "amount": billing.get("amount", ""),
                        "uuid": s.get("uuid", ""),
                        "id": s.get("id"),
                        "name": s.get("name", "Unknown"),
                        "display_index": s.get("display_index", 0),
                        "cpu_model": ", ".join(h.get("cpu") or []),
                        "virtualization": h.get("virtualization", ""),
                        "process_count": st.get("process_count", 0),
                        "platform": h.get("platform", ""),
                        "platform_version": h.get("platform_version", ""),
                        "arch": h.get("arch", ""),
                        "version": h.get("version", ""),
                        "mem_total": h.get("mem_total", 0),
                        "disk_total": h.get("disk_total", 0),
                        "swap_total": h.get("swap_total", 0),
                        "cpu": st.get("cpu", 0),
                        "mem_used": st.get("mem_used", 0),
                        "disk_used": st.get("disk_used", 0),
                        "net_in_speed": st.get("net_in_speed", 0),
                        "net_out_speed": st.get("net_out_speed", 0),
                        "net_in_transfer": st.get("net_in_transfer", 0),
                        "net_out_transfer": st.get("net_out_transfer", 0),
                        "uptime": st.get("uptime", 0),
                        "load1": st.get("load_1", 0),
                        "last_active": last,
                        "country_code": (s.get("geoip") or {}).get(
                            "country_code", ""),
                    })
                if path.startswith("/api/servers/"):
                    ident = path.split("/", 3)[-1]
                    one = next((x for x in out
                                if str(x.get("uuid")) == ident
                                or str(x.get("id")) == ident), None)
                    return self.sendb(200, json.dumps(
                        {"success": bool(one), "data": one},
                        ensure_ascii=False).encode(),
                        "application/json; charset=utf-8")
                return self.sendb(200, json.dumps(
                    {"success": True, "data": out}, ensure_ascii=False).encode(),
                    "application/json; charset=utf-8")
            except Exception:
                return self.sendb(502, json.dumps(
                    {"success": False, "error": "upstream unavailable"}).encode(),
                    "application/json")

        self.sendb(404, b"not found", "text/plain")


if __name__ == "__main__":
    ThreadingHTTPServer((HOSTNAME, PORT), H).serve_forever()
