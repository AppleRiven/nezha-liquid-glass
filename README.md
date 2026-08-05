# Nezha Liquid Glass

A **Liquid Glass** frontend + lightweight API proxy for the
[Nezha](https://github.com/nezhahq/nezha) monitoring dashboard. Glassmorphism
UI, live metrics, 24h latency grid, per-server detail pages with on-browser
history charts, and monthly traffic statistics — no Node.js build step, just
a single Python server.

![logo](assets/logo.svg)

## Features

- 🪟 **Liquid Glass design** — frosted panels, aurora background, light/dark
  theme toggle (persisted)
- 📊 **Live overview** — sortable table or card view, search, online/offline
  filters, CPU / memory / disk meters, real-time network rates
- 🧭 **24h latency grid** — per-server hourly connectivity cells with
  loss/avg-delay tooltips (`/api/lat-cells`, 55s server cache)
- 📈 **Detail pages** — `/instance/<id>` with CPU / memory / disk / network
  history charts (pure canvas, zero dependencies, samples kept in
  `localStorage` ~1h) plus uptime-monitor service curves
- 📦 **Traffic stats** — total / 24h / 7d / monthly transfer derived from
  server-side snapshots (10-min cadence, 45-day retention) served by
  `/api/traffic/<id>`
- ⚙️ **Zero-build, env-driven** — everything (title, description, dashboard
  link, wallpaper, ports) is configured via `.env`; HTML is rendered from
  templates at serve time
- 🔒 **Privacy-friendly** — no external JS/CSS assets, no tracking; only the
  optional wallpaper image is loaded from a remote URL (configurable)

## Requirements

- Python 3.9+ (standard library only — no pip dependencies)
- A running Nezha dashboard with an API token
- (Optional) nginx for TLS / public exposure

## Quick start

```bash
git clone https://github.com/<you>/nezha-liquid-glass.git
cd nezha-liquid-glass

cp .env.example .env
# edit .env: set NezhaBaseUrl + NezhaAuth (Bearer token from Nezha admin)

python3 server.py
# → http://127.0.0.1:4123
```

Open http://127.0.0.1:4123 — the index renders the server list. The detail
page is at `/instance/<server-id>` (or by UUID).

### systemd (recommended)

`deploy/nezha-liquid-glass.service`:

```ini
[Unit]
Description=Nezha Liquid Glass dashboard
After=network.target

[Service]
WorkingDirectory=/opt/nezha-liquid-glass
ExecStart=/usr/bin/python3 /opt/nezha-liquid-glass/server.py
Restart=always
RestartSec=3
# If your Nezha dashboard runs with ProtectSystem=strict, keep this:
# ReadOnlyPaths=/opt/nezha-liquid-glass/traffic.db.json

[Install]
WantedBy=multi-user.target
```

```bash
sudo cp deploy/nezha-liquid-glass.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nezha-liquid-glass
```

### nginx

Serve the theme at the site root and keep the Nezha backend on its own paths:

```nginx
location = /            { proxy_pass http://127.0.0.1:4123/; }
location = /app.css     { proxy_pass http://127.0.0.1:4123/app.css; }
location = /app.js      { proxy_pass http://127.0.0.1:4123/app.js; }
location = /detail.js   { proxy_pass http://127.0.0.1:4123/detail.js; }
location /instance/     { proxy_pass http://127.0.0.1:4123; }
location /assets/       { proxy_pass http://127.0.0.1:4123; }

# API: the server natively accepts both `/api/*` and `/theme-api/*` prefixes,
# so no rewrite is needed. Keep the legacy rewrite only if you must preserve
# the old nginx configuration:
location /theme-api/ {
    proxy_pass http://127.0.0.1:4123;
}
```

> If your frontend is served from a sub-path (e.g. `/status/`), set the
> corresponding `location` blocks and keep `/api/...`, `/instance/...`,
> `/assets/...` relative paths intact — the JS uses relative URLs.

## Configuration reference

| Variable | Default | Description |
|---|---|---|
| `NezhaBaseUrl` | `http://127.0.0.1:8008` | Nezha dashboard URL |
| `NezhaAuth` | *(required)* | `Bearer <token>` from Nezha admin |
| `NEXT_PUBLIC_CustomTitle` | `Server Status` | Site title |
| `NEXT_PUBLIC_CustomDescription` | `Server Observatory` | Subtitle |
| `NEXT_PUBLIC_DashboardUrl` | `/dashboard/` | Admin link; empty = hidden |
| `NEXT_PUBLIC_Footer` | auto | Footer text |
| `NEXT_PUBLIC_Wallpaper` | picsum URL | Comma-separated URLs; empty = off |
| `NEXT_PUBLIC_WallpaperRotateMinutes` | `10` | Wallpaper rotation |
| `PORT` / `HOSTNAME` | `4123` / `127.0.0.1` | Listen address |
| `TRAFFIC_SNAPSHOT_SECONDS` | `600` | Traffic snapshot cadence |
| `TRAFFIC_RETENTION_DAYS` | `45` | Snapshot retention |

## API endpoints (theme proxy)

| Endpoint | Description |
|---|---|
| `GET /api/servers[/<id|uuid>]` | Enriched server list |
| `GET /api/service` | Service latency summary |
| `GET /api/lat-cells` | 24h latency grid (cached 55s) |
| `GET /api/server-service/<id>?period=1d\|7d\|30d` | Uptime monitor series |
| `GET /api/traffic/<id>` | Traffic stats (total/h24/7d/month) |

## Security notes

- The theme server only holds a **read-only** API token — it cannot modify
  your Nezha configuration.
- `.env` and `traffic.db.json` are git-ignored; never commit them.
- Bind to `127.0.0.1` and expose via nginx with TLS (example above).

## License

MIT. See [LICENSE](LICENSE). Third-party icons: see [NOTICE](NOTICE.md).
