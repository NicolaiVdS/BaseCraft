BaseCraft web server
====================

Serves one published base (a .basecraftr made with File > Save As > Publish for web) to browsers.
The full operator guide is docs/web.md in the BaseCraft repository; this file is the short version.

Requirements
  - Linux (or any system with) Node.js 24 or later
  - a PostgreSQL or SQL Server the published base links to
  - a reverse proxy that terminates HTTPS (Caddy: see Caddyfile), mandatory off localhost
  - optional, for PDF: Chromium (apt install chromium fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu-core)

Install
  1. tar xzf basecraft-web-<version>.tar.gz -C /opt && mv /opt/basecraft-web-<version> /opt/basecraft-web
  2. useradd --system --home /var/lib/basecraft --create-home --shell /usr/sbin/nologin basecraft
  3. mkdir -p /etc/basecraft && cp config.example.json /etc/basecraft/config.json     (edit it)
  4. copy your .basecraftr to /var/lib/basecraft/ and set "base" in the config
  5. cp basecraft-web.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now basecraft-web
  6. cp logrotate /etc/logrotate.d/basecraft-web
  7. check:  curl http://127.0.0.1:8080/healthz   (answers ok)   and   journalctl -u basecraft-web

Try it by hand
  bin/basecraft-web --base /path/my-base.basecraftr --port 8080
  bin/basecraft-web user add --name ann --users users.json     (application accounts only)

Upgrade: stop the service, unpack the new tarball next to the old one, switch /opt/basecraft-web, start it. Your data
(the base, the users file, the audit log, the config) lives outside /opt/basecraft-web.
