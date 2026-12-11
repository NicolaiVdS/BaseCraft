# BaseCraft on the web: operator guide

BaseCraft Web serves one published base to browsers. People open forms, datasheets and reports in Chrome or Edge, sign in, and read or edit the data of a PostgreSQL or SQL Server database the base is linked to. Nothing is installed on their computers.

This guide is for the person who runs the server. It covers installing it (Docker or a plain Node.js machine), publishing a base from the desktop, accounts and roles, HTTPS, every setting, the audit log, backups and upgrades, the security model with its limits, and troubleshooting.

Contents: [Serve from the desktop](#serve-from-the-desktop-file--serve-on-the-network) · [How it works](#how-it-works) · [Install with Docker](#install-with-docker-compose) · [Install without Docker](#install-from-the-tarball-systemd) · [Publish a base](#publish-a-base-from-the-desktop) · [Accounts](#accounts) · [Roles and the whitelist](#roles-and-the-whitelist) · [Row-level security](#row-level-security-in-postgresql) · [HTTPS and the proxy](#https-and-the-reverse-proxy) · [Settings](#settings) · [Limits](#limits) · [Operations](#operations) · [Security model](#security-model-and-its-limits) · [Troubleshooting](#troubleshooting)

## How it works

```
browser --HTTPS--> Caddy --HTTP--> basecraft (Node 24) --> PostgreSQL / SQL Server   (yours)
                                      |  one worker process per signed-in user
                                      +--DevTools--> chromium sidecar  (PDF only, no network, no secret)
```

- **One server process, one base.** The server opens one published base: a `.basecraftr` file written by the desktop application. It holds the design (forms, reports, queries, macros, Python) and the *whitelist* of what browsers may use. Data lives in your database, linked tables as in the desktop application.
- **One worker per user.** Each signed-in user gets a worker process of their own. It holds that user's database connections (with database accounts, their own login), so the database enforces what that person may see.
- **The browser runs the interface**, including Python event code and macros (Pyodide, in the browser). It asks the server for data. Everything the server does for a request is checked against the whitelist and the account's roles first (see [Security model](#security-model-and-its-limits)).
- **PDF** of a report is made by a headless Chromium on the server side, with the same output as the desktop. Exports (CSV, Excel, XML, HTML) are built by the server and downloaded.
- **Browsers**: Chrome and Edge (Chromium family). Python needs cross-origin isolation, which needs HTTPS (or `localhost`). Other browsers are not supported yet.
- **Capacity** (release 1): tens of simultaneous users per server. Each session costs a worker (up to `workerMemoryMb`, 512 MB by default) and its database connections; PostgreSQL's `max_connections` (100 by default) is usually the first limit.
- **Licence**: BaseCraft is AGPL v3. Offering it over a network gives the users of the service the right to the source of the version you run (this repository, plus your changes if any). Keep that in mind before running a modified build.

## Install with Docker Compose

You need Docker with the compose plugin, a DNS name pointing at the machine (ports 80 and 443 open, for Caddy's automatic certificate), and a PostgreSQL or SQL Server the machine can reach.

```bash
# in a checkout (or unpacked source release) of BaseCraft:
cp .env.example .env                      # set BASECRAFT_HOST (your DNS name) and BASECRAFT_VERSION
mkdir data && cp /path/to/my-base.basecraftr data/
cp docker/config.example.json data/config.json     # set "base", "publicHost"
sudo chown -R 1000:1000 data              # the server runs as uid 1000 inside the container
docker compose up -d --build
docker compose ps                         # basecraft shows (healthy)
```

Open `https://<your name>/`. The first start needs a minute: Caddy asks for its certificate.

What `compose.yaml` runs:

| Service | Image | Does | Reachable from |
|---|---|---|---|
| `caddy` | `caddy:2` | HTTPS, certificates, request size limit | Internet (ports 80 and 443) |
| `basecraft` | built from `Dockerfile` (about 400 MB) | the web server | Caddy only |
| `chromium` | built from `docker/chromium/Dockerfile` (about 1 GB, mostly Chromium and fonts) | PDF rendering | the server only |
| `postgres` (profile `demo`) | `postgres:17` | a throwaway database to try things | `docker compose --profile demo up -d` |

PostgreSQL is **not** part of the stack: it is your database, with your backups. The `demo` profile is for trying BaseCraft out only.

The `chromium` service is on an `internal` network: no route out, no published port. Its DevTools port has no authentication, so **never publish it** and never attach another service to the `pdf` network. The container runs with `cap_drop: ALL`, a read-only root and no secret, so a hostile document cannot reach anything. The `basecraft` container is read-only as well; only `/data` is writable.

The data folder (`./data`, mounted at `/data`) holds: the published `.basecraftr`, `config.json`, the users file (application accounts), the audit log. Back it up (see [Operations](#operations)).

Secrets: the image holds none. Environment variables are visible to anyone who can run `docker inspect` on the host: restrict the Docker group, or put the password in `config.json` (mode 600, key `dbPassword`). Docker or compose secrets (a `dbPasswordFile` setting) are a possible follow-up, not implemented. With application accounts, the database service account's password goes in `.env` (`BASECRAFT_WEB_DB_PASSWORD`, file mode 600) or in `config.json` (mode 600), never on a command line.

Useful commands:

```bash
docker compose logs -f basecraft                       # the server's log
docker compose exec basecraft node /app/server/main.mjs user list --users /data/users.json
docker compose restart basecraft                       # after replacing the .basecraftr (new sessions see the new version)
docker compose pull caddy && docker compose up -d --build   # upgrade, see below
```

Several bases: run one compose project per base (different `name`, data folder and internal port) behind one Caddy that routes by host name; one server never serves two bases.

## Install from the tarball (systemd)

For a machine with Node.js 24 (24.22 or later) and no Docker. On Windows, Node.js 24.15.0 sometimes ended without a message while connections opened and closed, with or without BaseCraft's code; 24.22.0 and 24.23.0 did not in the same test. `npm run pack:web` (or the release asset) produces `basecraft-web-<version>.tar.gz` with the bundled server, the browser client, Pyodide, a launcher, a systemd unit, a logrotate file, a Caddyfile and a config example.

```bash
sudo tar xzf basecraft-web-0.9.4.tar.gz -C /opt && sudo mv /opt/basecraft-web-0.9.4 /opt/basecraft-web
sudo useradd --system --home /var/lib/basecraft --create-home --shell /usr/sbin/nologin basecraft
sudo mkdir -p /etc/basecraft && sudo cp /opt/basecraft-web/config.example.json /etc/basecraft/config.json   # trustProxy is false: set it to true only behind Caddy or nginx
sudo cp my-base.basecraftr /var/lib/basecraft/ && sudo chown -R basecraft: /var/lib/basecraft
sudo cp /opt/basecraft-web/basecraft-web.service /etc/systemd/system/
sudo cp /opt/basecraft-web/logrotate /etc/logrotate.d/basecraft-web
sudo systemctl daemon-reload && sudo systemctl enable --now basecraft-web
curl http://127.0.0.1:8080/healthz          # ok
```

Edit `/etc/basecraft/config.json` first (`base`, `publicHost`). The unit restarts the server whenever it exits, and runs it with a restricted view of the system. For PDF install a Chromium and fonts (`sudo apt install chromium fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu-core`) and set `"chromium": "/usr/bin/chromium"`; the browser then runs as the service's own unprivileged user. `"chromiumUid"` and `"chromiumGid"` exist for a server that runs as root (a container without `USER`); do not set them when the unit runs as `basecraft`, they would fail. If the server's own Chromium cannot use its kernel sandbox (a container, a restricted host), the better layout is the sidecar of the compose file with `"chromiumUrl"`; `"chromiumNoSandbox": true` is acceptable only inside a container of its own with nothing else in it.

Put Caddy (or nginx) in front for HTTPS: `Caddyfile` in the tarball. With nginx, pass the Host header unchanged (`proxy_set_header Host $host;`), the client address (`X-Forwarded-For`), the protocol (`X-Forwarded-Proto`), upgrade WebSockets, and set `client_max_body_size 20m;`.

Environment variables for secrets go in `/etc/basecraft/env` (mode 600): `BASECRAFT_WEB_DB_USER`, `BASECRAFT_WEB_DB_PASSWORD`.

## Publish a base from the desktop

1. Build the base as usual in BaseCraft (desktop): tables linked to PostgreSQL or SQL Server (External Data), forms, reports, queries, macros, Python.
2. **File > Save As > Publish for web.** The dialog lists the objects of the base and, for each, who may use it (roles). A form brings what it needs (subforms, row sources, charts, reports, macros, procedures): the dialog checks this *closure* and tells what is missing. A *web-readiness report* lists what the web refuses (raw SQL text, file dialogs, local paths, SendObject...).
3. **Start form**: the form that opens after the sign-in. When none is chosen, it is the database's own (Options > Current Database > Display Form), if it is published to the account. A published `AutoExec` macro runs after it, as on the desktop.
4. The dialog writes the whitelist into a `.basecraftr` file. Copy that file to the server (`data/` for Docker).
5. Restart the server (`docker compose restart basecraft`, `systemctl restart basecraft-web`). Sessions open at that time finish on the old version.

At start the server checks the whitelist against the base again: errors stop it (it prints why), warnings are printed. A base with **no whitelist is not served** (nothing is public by default).

**Rights over the data.** A published base is **read only until you tick more**. In the table list of the dialog, each table has *Read* (roles), then *Add*, *Change* and *Delete*: ticking a right gives it to the roles that may read (edit the roles beside the box to narrow it), unticking gives it to nobody. Each form has its own *Add / Change / Delete* boxes: a form's rights are a boundary (see Roles and the whitelist). **As the forms allow...** proposes the rights the published forms really use and shows them before you accept. For each form: Allow Additions / Allow Edits / Allow Deletions (a form whose bound controls are all locked, disabled or hidden does not edit; a Data Entry form only adds). A control that is hidden (Visible = No, or on a hidden section or tab page) or disabled gives no column. For each table: the roles of the forms that add, change or delete there, and the columns their controls write, one list for *Add* (a new record) and one for *Change*, so that a column only the adding form shows is not opened to *Change* (the link fields of subforms are in the *Add* list). A form on a query is read as the application itself writes through it: the key table of the query gets *Add* and *Delete*, and only the tables that own a bound, unlocked column get *Change*, with those columns; a form on a query the application cannot write through gives nothing, and the proposal says so. A form that macros open read only each time (`OpenForm` with the Read Only data mode everywhere it is opened, and nothing else names it) gets nothing; a form that code, a subform control or the start form can open otherwise is not told apart, and keeps its own rights. Columns that have a default value are not added because they have one: the server gives a new record its defaults. Accepting never widens a column list you had narrowed: the columns the forms write that your list refuses are named, and left out. The text above the proposal says what *Accept* sets (the form boxes, and the roles and columns of the tables listed) and what it leaves (every other table and who may read); tables that have write rights no published form uses are listed, with a box to remove those rights too. Nothing changes until you press *Accept*. **Writable columns** (under *Columns*, per table) limits what a browser may write through that table: one list, or, with *Different columns for Change*, one list for *Add* and one for *Change* (`insertColumns` and `updateColumns` in the file). Any list makes the whitelist *version 2*, which a server of an earlier release (0.9.0 to 0.9.2) refuses to start on instead of serving wider than you chose; a whitelist made by those releases has no list and means exactly what it meant. A new record through a query that joins tables adds a row to the key table only: the other tables are changed (their *Change* right and columns apply), never given a row. Ticking *Add*, *Change* or *Delete* while nobody may read the table gives no right (it would be given to nobody): name the roles that may read it first. **Action queries and data macros act beyond these rights, by design**: an action query changes what it targets whatever the boxes and column lists say, and its own roles are the only limit (the dialog says so beside the queries, and the readiness report warns when a role can run an action query on a table it may not change itself, or on a table that has a column list). The dialog warns when a form offers a write its table refuses to the form's roles, when a write role cannot read, and when a form has controls bound to columns that are not writable.

**Where writing works.** *Serve on the network* writes the tables of the open base, local tables too, as your own window does (the base is open in your BaseCraft, one writer for all). The **separate web server** opens the published `.basecraftr` read-only, shared by all its sessions, and the Docker image mounts it that way: a **local table is read-only there**. It writes tables linked to PostgreSQL or SQL Server (with the database's own rules) and BaseCraft data files made by *Split Database* that sit beside the base. The dialog and the `ready` command say so for each local table that has a write right (`localWrite`); under *Serve on the network* the finding does not appear.

Not available on the web in release 1: attachment upload (download works), local tables on the separate server (see above), linked files and local pictures outside the base, ODBC, Access automation.

**Linked files.** A table linked to a text file, an Excel sheet or an Access or SQLite file is read from the disk of the machine that runs the server, which is not the machine that made the base. The separate server therefore reads none of them: the *Publish for web* dialog shows an error for the table, and for each published query, form, report or macro that reads it, and the server refuses to start with a message that names the table (`fileLink`). Convert the table to a local table first (*Linked Table Manager > Convert to Local Table*), or link it to PostgreSQL or SQL Server. The one exception is a BaseCraft data file made by *Split Database*: it is read, and written as before, when its real path is in the folder of the published `.basecraftr` or below it (a file checked by its header, never another kind; a `..` or a link that leads out of the folder does not count, and the place is checked again at every use). Put the data file beside the base. A data file anywhere else stops the start with `dataFileOutside` ("put the data file beside the base"); the dialog cannot know where you will put the base, so it only warns. Even if a base reached the server unchecked, the data session opens no other linked file: the table answers `linkUnavailable|unsupportedKind`. *Serve on the network* keeps all its linked files (see below).

## Serve from the desktop (File > Serve on the network)

For a small team on one network, with no server to install: the BaseCraft application itself serves the base it has open. Browsers (Chrome or Edge) open `https://<this PC>:8443/`, sign in with a BaseCraft account and use the published forms, datasheets and reports. A local `.basecraft` (SQLite) base is **writable** from the browsers.

**Start.** Open the base, then File > Serve on the network (a page of the File tab). A `.basecraftr` base can serve too; its list is fixed in the file. A base whose active content (macros, code) is not enabled on this PC is not served: enable the content first (the browsers would run it), and if you disable it later the browsers follow.
1. *Choose what to publish...* (a `.basecraft` base): the Publish for web list (see above) is saved in the base; a `.basecraftr` already holds its list. A base with no list is not served.
2. Add accounts (name, password of 10 characters at least, roles). They are BaseCraft accounts of **this PC**, kept in your user folder (`web-serve/users.json`, passwords hashed with scrypt, never in the base, so copying the base never copies them). Roles are the names the published objects use. Changes apply at once to people already signed in.
3. Choose the port (8443) and who can connect: *This PC only* (default) or *Everyone on the network*. Start.

The panel gives the addresses to hand out (machine name and IP addresses), who is connected, the readiness check (what the web refuses in this base) and the last lines of the audit log (`web-serve/audit.log`).

**Linked files.** Tables linked to text, Excel, Access, SQLite or BaseCraft data files (a split database's data file) are read from this PC by the browsers, as in your own window: they are your files, in a base whose content you enabled. Nothing is refused for them here, unlike on the separate server (see Linked files above). Publish only what every account may see.

**Server-linked tables.** If the list publishes tables linked to PostgreSQL, SQL Server or ODBC, the browsers read and write them with *this PC's connection*, that is with your own rights on the server. The database's per-person rules (row-level security, grants per login) do not see the browser users, they all act as you. The Serve page and the Publish for web dialog list these tables as a warning. Publish only what every account may see, or use the separate web server with database accounts (see Accounts above).

**One writer.** The browsers' calls go to the same data process as your own window: your editing keeps working, every write (yours or a browser's) goes through one queue, and each side sees the other's changes (the browsers refresh within about a second; your window refreshes when a browser writes). A slow query from a browser can make your next action wait: there is no time limit on a browser's call here (the standalone server has one); only Stop on your own window ends a running query. The base must stay open: closing it, or quitting BaseCraft, stops the serving (connected browsers get a notice first).

**Windows firewall.** The first time you serve to the network, Windows asks to allow BaseCraft: choose *Private networks*. For *This PC only* nothing is exposed.

**The certificate.** BaseCraft generates a self-signed certificate for this PC (valid 398 days, listing this PC's name, `name.local`, its addresses and `localhost`; made again at the next start when an address is new or fewer than 30 days remain) and shows its SHA-256 fingerprint in the panel. A browser warns once because no authority signed it. To check it is yours, compare the fingerprint the browser shows (the certificate details) with the panel's. To stop the warning on a client PC, import `web-serve/cert.pem` (copy it to that PC; it is public) as a trusted root: Windows, *certmgr.msc > Trusted Root Certification Authorities > Import*; Chrome and Edge then accept it. Python in forms needs a secure context: a page opened after clicking through the warning may refuse Python, a trusted certificate does not. The private key (`key.pem`) stays in your user folder, readable only by you; never copy it.

**When the network changes** (another Wi-Fi, a new address, a PC woken from sleep) the panel says so: stop and start serving again, the addresses and the certificate are then renewed. A change of password or roles, or removing an account, ends that account's sessions at once.

**Limits.** Same rules as the web server (whitelist, roles, throttles, audit, sessions), with these differences: no PDF made by the server (the browser prints), attachments cannot be uploaded, linked server tables use the logins your own window already holds (the browsers' accounts are BaseCraft accounts), numbers and dates use this PC's region, design channels are refused as always. After you change the design (forms, queries) the list is read again at the next *Start serving*. Use *Everyone on the network* only on a network you trust: the sign-in page is reachable by anyone who can reach the port.

## Accounts

Two ways to sign in, set by `"auth"`:

**Database accounts (`"auth": "database"`, the default).** The person signs in with their own PostgreSQL or SQL Server login. The server connects with it, so the database's rights and row-level security apply to *that person*. No password is stored by BaseCraft. Best for staff on a LAN or VPN, and whenever the database must know who writes. The base is linked with server credentials that are not stored in it: the first sign-in supplies them.

**Application accounts (`"auth": "app"`).** BaseCraft keeps its own users file (passwords hashed with scrypt) and connects to the database with **one service account** for everybody. Best for external clients who must not have database logins. Needs `"users"` (the users file) and the service account in `BASECRAFT_WEB_DB_USER` / `BASECRAFT_WEB_DB_PASSWORD`. The service account should be as small as possible: `SELECT`/`INSERT`/`UPDATE`/`DELETE` on the tables of the whitelist and nothing else, no DDL, no other schemas. Every write reaches the database as that one login, so per-person rules in the database do not apply: use database accounts for those.

Manage application accounts with the command-line tool (the password is read from standard input or `BASECRAFT_WEB_NEW_PASSWORD`, never from an argument):

```bash
docker compose exec basecraft node /app/server/main.mjs user add --name ann --roles sales,reports --users /data/users.json
docker compose exec basecraft node /app/server/main.mjs user list --users /data/users.json
#   passwd | roles | disable | enable | remove      (tarball: bin/basecraft-web user ...)
```

The server re-reads the users file on every request: removing or disabling an account ends its session at once, new roles apply at once. Keep the file mode 600 (a warning is printed otherwise). Each change is written to the audit log.

Roles come from the users file in both modes. In database mode a login with no entry has no role (it still gets what the whitelist gives to `*`); add an entry with `--nopassword true` named **exactly** as the database login (PostgreSQL role names are case-sensitive) to give it roles.

Sessions: idle timeout 30 minutes (`sessionIdle`), absolute 12 hours (`sessionMax`), a few sessions per account (`maxPerUser`). Logging out or expiring closes the user's worker and database connections.

## Roles and the whitelist

Each right is a list of roles: `[]` nobody, `["*"]` every signed-in account, else the accounts holding one of the roles. For tables there are four rights (read, insert, update, delete); forms, reports, queries, macros and modules have one list; forms also say whether the form may edit, add and delete; reports list their export formats (`pdf`, `xlsx`, `csv`, `xml`, `html`).

Rules the server applies, whatever the browser sends:

- A name outside the whitelist, or not allowed for the account, answers *not found* (no probing).
- A **form's rights are a boundary**: a form bound to a query over table T that is read-only refuses writes to T from that account, unless another form it may open allows the write.
- **Writes** need the table's right *and* a form that allows it (when a published form is bound to the source).
- The **domain functions** (`DLookup`, `DCount`, `DSum`…) of a published form or report ask the server (`domainRun`): the domain must be a table or saved query the account may read, else the answer is the one of a name that does not exist; the expression and the criterion cannot hold a subquery nor another domain function (as in a Where Condition); the server decides on the parsed text, so no spelling gets past it, and a call carries 16 parameters at most. Written in a published *query*, they run with the query's designer's power, as any table the query reads.
- A **multivalued field** (an imported Access field: its values are rows of a table of their own) in a published query: the query reads that table as it reads any table, with its designer's power, so an account that may not read the table still sees the values the query shows (the column, or `Field.Value` as rows), and only those; the table's name is hidden from it, as the name of any table a query reads that it may not read. The browser names only the columns the query has: a criterion on one is a criterion on the query's output, any other name is an unknown field, and a column of this kind is neither sorted nor totalled. The table of values itself, by every call, is a table like another: unknown to an account that may not read it, and its rows are written with that table's rights. Raw SQL stays refused, so is `.Value` in a Where Condition.
- A published **action query** keeps its designer's power, like a stored procedure: its roles are the privilege. Publish for web and the server start warn when an action query's roles are wider than the write roles of the tables it names (always, for a pass-through action query).
- **Exports** always come from a published report's source, and an export holds **only the columns the report reads** (control sources, group and sort fields, fields used in expressions), chosen by the server; the rows are the ones the login may read. With several reports on one source, the union of their columns. This keeps a download to what the report shows; it is **not a column boundary**: an account that may read a table or query reads all its columns through the datasheet calls. Hide a column from an account with a grant or a view in the database, not with a report. Publish for web lists the unused columns as information.
- A table may list the **columns a browser may write** (`writeColumns`): any other column is refused on insert, update, attachment removal and on a record saved through a query (by the column's origin table; a calculated column is refused where its table limits columns), whatever the page sends. With no list, any column the roles allow, as before; the database's own grants still apply. A key column cannot be changed through `rows.update`, whatever the list says.
- A table's rights are **per table, not per record**: an account that may change a table changes any record of it that it can name. A form's filter or record source is no boundary; keep rows apart with row-level security in the database (database accounts). Action queries and data macros run with their designer's power (a data macro that writes another table does so whatever that table's rights).
- The rights ticked in the dialog are checked at every call on every served channel (`rowsInsert`, `rowsUpdate`, `rowsDelete`, `attRemove`, `sourcesSave`, the action queries); `rowsInsertMany` (paste in bulk) is not served: a browser pastes record by record, each with its rights and its audit line. An account's roles are read at each call: removing a role (or the account) takes effect on the next call of a page that is already open. The whitelist itself is read at the server's start.
- Pass-through (raw SQL) queries run the text their designer wrote; publish one only if it may run with the rights of whoever calls it.

## Web readiness and conversion (Publish for web)

When *Add what is required* completes the list, each required object gets the roles of the published objects that need it, along the chain (a form for managers gives its table to managers only), never the roles of everything published. A saved whitelist is not changed silently: the dialog lists the tables readable by more roles than the objects that need them and offers *Narrow to what is needed*.

**On a phone.** The page declares a viewport: the Navigation Pane is a menu laid over the document (hidden at the start, and hidden again if the application shows it once its session is read, until the first touch; a tap on an object opens it and closes the menu), the signed-in bar sits over the tab row, never over the status bar, forms scroll in both directions and keep their design, text boxes are 16 px so the phone does not zoom, a field that takes the focus is scrolled clear of the keyboard. Datasheets scroll by touch (a drag); editing a cell needs a tap, then the keyboard. As on the desktop (and in Access), a record being edited stays pending when you open another object: its tab shows the unsaved bullet, and it is saved when you leave the record or close the form; the page asks before it is closed with an unsaved edit.

**Start errors.** The server and `ready` say the cause and the remedy in words: a missing file (in Docker, the folder is not mounted), a file the server's user may not read or write (Docker runs as user id 1000: `chown -R 1000:1000 data`), a base in another format, a port already used, an address that is not this machine's, a read-only data folder.

Python and macros run in the browser under the same whitelist as the interface, and the web refuses what only a desktop can do. **File > Save As > Publish for web** shows a *Web readiness report*, and the server prints the same list at start. Without opening the desktop:

```sh
node out-web/server/main.mjs ready --base published.basecraftr [--json]     # exit code 1 when there is a finding
```

Each finding names the object, the line (Python) or the action number (macro), what is refused and how to fix it: the `RunDataMacro` action (a data macro runs only in the desktop data engine; a browser cannot start one, and the table events that fire on a write run there, not in the browser), SQL text (`db.execute("...")`, `docmd.run_sql`, `db.open_recordset("SELECT ...")`, macro RunSQL, a record or row source typed as SQL), files, programs, network, mail, exports to a file, direct ODBC or SQLite access, menu commands, local tables that are written (a local table is read-only on the web), Attachment columns (files download, they are not added), objects opened by code but not published, and the columns of a source an export leaves out. Python is read token by token (strings and comments are not confused); names are not followed, so a call through an alias or built at run time is not seen.

**Conversions.** For constant SQL text, *Convert...* shows a preview and then creates a saved query (action or select), rewrites the code to run it by name and keeps the original as a comment. `db.execute("QueryName", {"p": 1})` runs a saved action query (new in this release; also on the desktop). `[Forms]![F]![C]` and `[TempVars]![x]` in the SQL of Python code become named parameters passed by the call (`forms["F"]["C"].value`). The new query is published for the roles of the code that runs it. SQL built at run time is reported, not converted: save a query with parameters and pass the values.

**Database constraints.** *Database constraints...* writes a SQL script (PostgreSQL or SQL Server) from the rules BaseCraft keeps in its front end on server-linked tables: Required, Allow Zero Length, Validation Rule, the table's Validation Rule, unique indexes, Limit To List (a foreign key for a table list, a CHECK for a value list), Default Value; then commented templates for GRANT (from the whitelist's table rights) and row-level security (PostgreSQL policy, SQL Server security policy). Expressions are translated for the dialect (text comparisons without case, Like wildcards, Nz, IIf, dates...); what cannot be translated (a Python function, a form reference, a subquery, `Like` with `#`) is listed at the end of the script, never guessed. BaseCraft never runs the script: review it, test it on a copy, run it yourself. Rows already in the table that break a rule make a statement fail: fix the data first.

The sample application in `samples/web-app/` goes through all of this.

## Row-level security in PostgreSQL

Per-person row rules belong in the database, with **database accounts**: then the policy sees the person. Example, each salesperson sees and edits their own rows, a manager sees all:

```sql
CREATE ROLE ann LOGIN PASSWORD '...';     -- one login per person (or per group, with group roles)
CREATE ROLE manager_group NOLOGIN; GRANT manager_group TO ann;

CREATE TABLE sales (id serial PRIMARY KEY, product text NOT NULL, amount numeric(10,2),
                    owner text NOT NULL DEFAULT current_user);
GRANT SELECT, INSERT, UPDATE, DELETE ON sales TO ann;
GRANT USAGE, SELECT ON SEQUENCE sales_id_seq TO ann;

ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales FORCE ROW LEVEL SECURITY;   -- the table's owner is subject to the policy too (without it the owner bypasses RLS)
CREATE POLICY own_rows ON sales
  USING (owner = current_user OR pg_has_role(current_user, 'manager_group', 'member'))
  WITH CHECK (owner = current_user OR pg_has_role(current_user, 'manager_group', 'member'));
```

Reports, datasheets, exports and PDF then show each login only its own rows. On SQL Server, use views with `SUSER_SNAME()` filters or its row-level security feature. With application accounts there is only the service login, so rules per person must be written another way (separate views or separate bases per client).

A rule that must hold on the web goes into the database (constraints, grants, policies): a rule written in Python, a macro or a form property runs in the user's browser and can be bypassed.

## HTTPS and the reverse proxy

HTTPS is required off `localhost` (secure cookies, cross-origin isolation for Python, the clipboard). The server speaks plain HTTP and expects a proxy to terminate TLS. Tell it so:

- `"trustProxy": true`: believe `X-Forwarded-For` and `X-Forwarded-Proto` (and set the cookie `Secure`, with the `__Host-` prefix). Without it the server prints a warning when it listens on a non-loopback address.
- `"trustProxyHops": 1`: number of proxies in front. The client address is the `X-Forwarded-For` entry that many from the right; the left side is the client's own claim and is ignored. Use 2 with a CDN in front of Caddy.
- `"publicHost": ["bases.example.com"]`: the host names the server answers to (`421` otherwise). The proxy must pass the `Host` header **unchanged** (Caddy does by default; nginx: `proxy_set_header Host $host;`). Behind a non-standard port the name includes it (`bases.example.com:8443`). `/healthz` answers whatever the host.
- The largest request body is a report's HTML for the PDF (`maxPrintMb`, 16 MB by default): let the proxy accept 20 MB (the Caddyfile does) and refuse more.
- Slow clients: `headersTimeout` (15 s), `requestTimeout` (60 s), `keepAlive` (5 s). Keep the proxy's own timeouts above the longest PDF (`pdfTimeout`, 60 s).

The application sends its own security headers (Content-Security-Policy, COOP/COEP, `nosniff`, frame and referrer rules): do not add or strip headers in the proxy. The one exception is HSTS (`Strict-Transport-Security: max-age=31536000`), which the Caddyfiles add because only the TLS terminator knows the site is HTTPS only (no `includeSubDomains`, no `preload`: add them only when every sub-domain is HTTPS).

Body sizes: the Caddyfiles accept 1 MB on every route and 20 MB on `/api/report/pdf` only.

In Docker, **set `publicHost`** in `config.json` (the example does): without it the server answers any Host header. Behind Docker's userland proxy or IPv6, the address Caddy sees can be the bridge's, not the client's: check the audit log's `ip` field after the first sign-in. With one proxy `trustProxyHops` stays 1 (Caddy writes the address it saw into `X-Forwarded-For`), but if Caddy sees the bridge address, give it the real one (`network_mode: host` for Caddy, or a firewall redirect).

## Settings

Order of precedence: command line, then environment variable, then the JSON config file (`--config /data/config.json`, keys are the flag names without `--`; booleans and lists are JSON booleans and arrays). Secrets never go on the command line.

| Setting | Default | Meaning |
|---|---|---|
| `base` | none | the published `.basecraftr` (required) |
| `host`, `port` | `127.0.0.1`, `8080` | listen address (the Docker image listens on `0.0.0.0`) |
| `auth` | `database` | `database` or `app` |
| `users` | `basecraft-web-users.json` | users file (application accounts and roles) |
| `audit` | `basecraft-web-audit.log` | audit log, JSON lines |
| `auditMaxMb`, `auditFiles` | `10`, `5` | the audit log is rotated at this size (MB) and this many files are kept, the current one included (`.1` is the newest of the others): 50 MB at most by default |
| `trustProxy`, `trustProxyHops`, `publicHost` | `false`, `1`, none | see HTTPS |
| `region` | `en-US` | default locale (each browser's Accept-Language wins per user) |
| `refresh` | `30` | seconds between checks for data changed by other applications; writes through the server are pushed at once. Raise it with many users |
| `idle` | `300` | seconds of idleness before background refresh slows |
| `sessionIdle`, `sessionMax` | `1800`, `43200` | session idle and absolute lifetime (seconds) |
| `maxPerUser`, `maxSessions` | `3`, `64` | sessions per account, in all |
| `callsPerSecond` | `50` | calls per second per login |
| `workerMemoryMb`, `callTimeout` | `512`, `60` | memory cap of a user's worker, seconds before a call is abandoned |
| `headersTimeout`, `requestTimeout`, `keepAlive` | `15`, `60`, `5` | HTTP timeouts (seconds) |
| `chromiumUrl` | none | the Chromium sidecar, `ws://chromium:9222` (also `BASECRAFT_WEB_CHROMIUM_URL`); wins over `chromium` |
| `chromium` | none | a Chromium executable the server starts for each PDF (also `BASECRAFT_WEB_CHROMIUM`) |
| `chromiumUid`, `chromiumGid` | none | Linux: run that local Chromium as this unprivileged user (the server must be root or that user) |
| `chromiumNoSandbox` | `false` | Chromium without its own sandbox, only inside a container of its own |
| `pdfTimeout`, `maxPdf`, `maxPdfPages`, `maxPdfMb` | `60`, `2`, `500`, `100` | PDF limits: seconds, at once, pages (longer is refused), size |
| `maxPrintMb`, `maxImageMb` | `16`, `8` | document HTML and one picture sent for a PDF |
| `maxExports`, `maxExportRows`, `maxExportMb` | `4`, `100000`, `100` | exports at once, rows, file size |
| `outputWait`, `outputsPerMinute` | `10`, `30` | a download waits this long for its place (then 429); per account per minute |
| `exportFormulaGuard` | `true` | text cells starting with `= + - @` get an apostrophe in CSV, XML and HTML exports |
| `dbUser`, `dbPassword` | none | the service account (application accounts); `BASECRAFT_WEB_DB_USER`, `BASECRAFT_WEB_DB_PASSWORD`. Never on the command line |
| `dev`, `token` | off | development only: a shared token instead of accounts. Never in production |
| `languages` | none | a folder of [language files](translating.md), offered in each browser's Options besides the built-in languages; read when the server starts |
| `client`, `python`, `worker`, `tokenFile` | next to the server | where the browser client, Pyodide, the worker and the dev token file are |

`--region`-style locale, language and number formats follow each browser user; the server's `region` is only the default.

## Limits

- Measured (`node scripts/web-load.mjs --sessions 50 --seconds 180`, Windows laptop under other load, PostgreSQL 16 in Docker, 50 signed-in sessions reading, writing and exporting a small table): no error, about 70 operations a second, median 14 ms for a page of rows, 28 ms for an insert, 47 ms for an export of 200 rows; 95th percentile 0.17 s (read) to 0.75 s (insert); 99th percentile 2 to 5 s (queueing behind other work on a loaded machine); about 30 MB of server memory per session on top of 94 MB idle (a heavier base costs more: count `workerMemoryMb`). Sign-ins are the slow part: at most 8 at once, each opens a data process (about 2 s), so 50 people signing in at the same second wait up to 18 s and some get `429 busy` and retry.
- Tens of simultaneous users per server. Memory: about `workerMemoryMb` per user plus the browser-side Pyodide (in the user's browser). `maxSessions` (64) refuses more with a 503.
- Database connections: a few per signed-in user. Check `max_connections` (PostgreSQL) or the SQL Server connection limit against `maxSessions`.
- A call that runs longer than `callTimeout` is abandoned. A PDF over `maxPdfPages` or `maxPdfMb` is refused (not truncated).
- Logins are rate limited per address and per account (lockout 5 minutes after 5 failed attempts, growing delay); calls, downloads and refusals are limited as in the table above.
- No attachment upload, no design editing, no raw file access on the web.
- What waits in memory to be sent is bounded by admission, and a slow reader is never closed to make room. The server has a budget of 96 MB and each account 32 MB, counted for what waits to be given to the sockets. A call that could fill them (a page, a lookup, a chart, a design, an attachment, a PDF) waits for its turn *before* it is computed, counted for the size it will have (a page: the rows it asks for times what a row of that table weighed last time; an attachment: its size); after ten minutes without room it answers "the server is busy" and the browser asks again later. An answer under 256 KB waits only for its own account's share; an account with nothing waiting is let in for a page of up to 8 MB, whoever else fills the server (all such pages together hold 64 MB at most, then they wait as the others), and for one large answer when the total is free. At most 6 large calls are computed at the same time in the server (4 per account), whatever their estimates say: the slot is given back when the answer is computed, not when it has been sent. An answer leaves in slices of 32 KB (WebSocket fragments, HTTP writes), each given to the socket when the one before was taken: what has not left is counted exactly, and a push waits behind the answer in progress. A connection is closed for one reason only: no slice was taken for 60 s while some waited (it reads nothing at all). A browser that reads a byte a second keeps its own account's share busy and nobody else's; the audit log names it (one `rate.limited` line). A login downloads 4 files at once (attachments, exports, PDFs); the others wait for their turn, up to a minute, none is refused.
- No answer to a call is larger than 32 MB. The cap is counted where the rows are read (a page that would pass it is never built): the server answers `bc:tooLarge`, and the browser's page asks the same page again in two halves, each in halves again if need be, down to one row, then joins them: a user with large memos sees their records as before (a write between the halves is seen as between two pages). One row alone is never refused for its size. The bounds of the other calls: a lookup list 5,000 rows, a chart its grouped rows, attachment previews 1,000 faces, pictures 1 MB each, a design its stored size, an attachment 25 MB, an export 100,000 rows and 100 MB (streamed), a PDF 100 MB; everything a call returns is also refused above 32 MB. A very large answer (32 MB at 125 KB/s is about four minutes) keeps the small answers and pushes of the same connection waiting behind it: another tab, or another connection, is not held.

## Operations

**Health.** `GET /healthz` returns `ok` with no sign-in and for any Host. Docker runs it as the container's health check. Use it for a monitor (an HTTP check on the public name checks Caddy, the proxy chain and the server together).

**Logs.** The server writes its start-up lines, warnings and errors to standard output (`docker compose logs`, `journalctl -u basecraft-web`). It exits with code 1 on an uncaught error; the supervisor (`restart: unless-stopped`, `Restart=always`) starts a clean one.

**Audit log.** `basecraft-web-audit.log` in the data folder, one JSON object per line: sign-ins (ok, failed, locked), sign-outs and expiries, refusals (repeated ones once per 10 s), rate limits, every write (account, address, object, number of rows and their references, never values), every PDF and export, administrative changes to the users file. Fields are cut at 200 characters. The server rotates the file itself (`auditMaxMb`, `auditFiles`): `basecraft-web-audit.log.1` is the one before, then `.2`... and the oldest goes. It writes to the file at the path: moved or deleted by logrotate or by hand, it is opened again within a second. Refused sign-ins are limited so that a stranger cannot push the history out: the first 10 failed and the first 10 blocked ones of an address in a minute, and the first 60 of all addresses together, are written one by one; every other one of that minute (a repeated line included) is counted in an `audit.summary` line (`of`, `ip`, `n`, `seconds`; `ip` is `*` for the all-addresses limit; the names typed are not kept), so lines written and counted add up to the attempts. Successful sign-ins, the refusals and limits of signed-in accounts, writes and every other event are never held back (the rotation bounds the disk: a signed-in account that keeps asking for names that do not exist can still push older lines out in about an hour, so ship the files to your log system). Logrotate (`copytruncate`, in the tarball) still works but is no longer needed to bound the size.

**Backup.** Back up (1) the data folder, with the `.basecraftr`, the users file and the audit log taken **together** (the users file and the base go with each other; the log is what explains them), plus `config.json`; the `.basecraftr` is a single file you can also keep in version control as the published artefact; (2) the database, which is the DBA's usual backup. The server holds no other state; sessions are in memory (a restart signs everybody out).

**Replacing the published base.** Copy the new `.basecraftr` over the old one (or point `base` to a new name) and restart the server. A restart takes a few seconds; open pages reconnect and ask for sign-in if their session ended.

**Upgrade.** Docker: `git pull` (or unpack the new source), set `BASECRAFT_VERSION` in `.env`, `docker compose up -d --build`; the data volume is untouched. **Rollback**: set `BASECRAFT_VERSION` back to the previous value and run `docker compose up -d` (the previous tagged images are still on the machine until you prune them). Tarball: stop the service, unpack the new tarball beside the old, switch `/opt/basecraft-web`, start the service. Read the release notes first: a new version may change the whitelist format (the server tells at start). Publish the base again with the matching desktop version when the notes say so.

**Updating Chromium.** Rebuild the sidecar (`docker compose build --pull chromium && docker compose up -d chromium`) now and then: it is the part that parses hostile documents.

The web server and the browsers never check for a new BaseCraft version: the notice (README, "New version notice") belongs to the desktop application.

## Security model and its limits

The full threat model (assets, actors, trust boundaries, STRIDE, residual risks, operator duties) is in [web-threat-model.md](web-threat-model.md).

The browser is treated as hostile. It can change the JavaScript, the Python in memory, and send any request.

What the server enforces for every request, from the whitelist and the account's roles: which objects exist for that account; which tables are read, inserted, updated and deleted; which reports and export formats; row limits and rates. Database accounts add the database's own rights and policies on top. Passwords are never kept by the server code, never logged, never in the front-end file. Cookies are `HttpOnly`, `SameSite=Strict`, host-bound and `Secure` behind HTTPS; sign-in and state-changing requests check the request's origin.

What it does **not** do, and you must plan for:

- **Python and macros run in the user's browser.** A `Before Update` check, a hidden button, a Python-side filter is advice for honest users and can be bypassed. Any rule that must hold goes into the database (constraints, grants, policies) or the whitelist.
- **No column or row restriction of BaseCraft's own.** With database accounts the database decides; with application accounts the service account's grants decide for everyone.
- **An export holds the columns its report reads**, every row the login may read (the server limits the columns of the file; the database limits the rows and, for what the account can read anyway, the columns).
- **Sizing**: `maxSessions` times `workerMemoryMb` must fit the container's memory (the compose file's 4 GB holds about 6 sessions at 512 MB; raise `BASECRAFT_MEMORY` or lower `workerMemoryMb`/`maxSessions`). A worker's cap does not cover buffers of exports and pages.
- **Database accounts**: any login the database accepts can sign in. Do not give the web a superuser: sign-in with `postgres` or `sa` runs the data process with that login. Use an application account design, or a database that only holds login roles meant for the web.
- **Action queries are a privilege**: whoever holds the role runs them as written.
- **A PDF is made from HTML the browser sends.** An account that may print one report can have any HTML of its own printed to PDF. The page has no network, no script and no data of the server in it, and runs in the sidecar, so the impact is limited to producing a PDF, using the Chromium's time and memory.
- **The audit log is evidence, not prevention**; protect it from the service's own account if you need it tamper-evident (ship it off the machine).
- Single base per server, tens of users: this is not a multi-tenant platform. Separate bases for separate customers means separate containers, networks and databases.

Hardening checklist: HTTPS only; `publicHost` set; the sidecar on the internal network only; images rebuilt regularly; the service account's grants minimal; users file and secrets mode 600; database not reachable from the Internet; monitor `/healthz` and the audit log.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Server exits at start: `this base has no web whitelist` | Publish the base with *Publish for web* and use that `.basecraftr`. |
| Server exits with `ERROR: ...` lines | The whitelist names an object the base no longer has, or a form needs an unpublished object: re-publish. |
| `421 Misdirected request` | The Host header is not in `publicHost` (a proxy that rewrites Host, or a missing port in the name). |
| Sign-in works but the browser returns to the login page | The cookie is not kept: no HTTPS, or `trustProxy` is false so the cookie lacks the secure name; check `X-Forwarded-Proto` reaches the server. |
| Python does not start in the browser | The page is not cross-origin isolated: not HTTPS, or a proxy strips the COOP/COEP headers. Use Chrome or Edge. Served from the desktop: the certificate is not trusted on that PC (see *The certificate*). |
| The server ends on Windows with no message (exit code 3221226505) | An older Node.js 24: install 24.22 or later. |
| `WARNING: listening on ... with no TLS terminator declared` | Set `"trustProxy": true` behind a proxy; otherwise bind to `127.0.0.1`. |
| `WARNING: no --chromium and no --chromiumUrl` | PDF falls back to the browser's own print. Configure the sidecar (`chromiumUrl`). |
| PDF fails (`503`/`bc:printFailed`) | Is the `chromium` container running (`docker compose ps`)? `docker compose logs chromium`. The sidecar must be on the same internal network and named as in `chromiumUrl`. |
| PDF shows boxes instead of characters | A font is missing in the sidecar: add a font package to `docker/chromium/Dockerfile` and rebuild. |
| `429` on sign-in | Login limits (per address and per account); wait, or look at the audit log (`login.blocked`). |
| `503` and the audit log says sessions are full | `maxSessions` reached: raise it if memory and database connections allow. |
| A user sees no data | Database account: the login lacks `SELECT` or a policy hides every row. Application account: the service account lacks the grant, or the roles do not match the whitelist. |
| Changes made in another tool appear late | Raise or lower `refresh` (seconds); writes through the server are pushed at once. |
| Container cannot write `/data` | The folder is not owned by uid 1000 (`chown -R 1000:1000 data`). |
| Caddy cannot get a certificate | DNS does not point at the machine, ports 80/443 are closed, or `BASECRAFT_HOST` is not the public name. With `localhost` Caddy uses its own local CA (the browser will warn). |

To check the whole chain after an install or upgrade, `scripts/docker-smoke.sh` in the repository builds both images, starts the stack with a throwaway PostgreSQL and checks sign-in, `/healthz`, a PDF through the sidecar and an export (this is also what the CI job runs).
