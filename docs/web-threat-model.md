# BaseCraft Web: threat model

Scope: the web server (`src/server`), its browser client (`src/web`, the shared renderer), the PDF sidecar, the published base file and the operator's deployment (Caddy, container or systemd, database). This is the document behind [the operator guide's security model](web.md#security-model-and-its-limits). It lists what is protected, who attacks it, where trust changes, how data flows, and for every STRIDE category what stops the attack and what is left. The hostile test suite that exercises it is `tests/e2e-web/attack.spec.ts`; the load numbers are in section 8.

## 1. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| Business data | the whole point; confidentiality and integrity per role | the operator's PostgreSQL or SQL Server |
| Database credentials | the service account (application accounts) or each user's own login (database accounts) | environment of the server process; the data process of a signed-in user (never in the base file, logs, or the browser) |
| Accounts file | password hashes (scrypt) and roles of application accounts | `users.json`, mode 0600 |
| The published base (`.basecraftr`) | design, Python and macros, and the whitelist; a tampered whitelist widens access | read-only volume |
| Session cookies | possession is the login | the user's browser (HttpOnly, SameSite=Strict, `__Host-` under TLS) |
| Audit log | evidence of what was asked and refused | append-only file the service writes |
| Availability | tens of users share one process, one Chromium, one database | the host |

## 2. Actors

| Actor | Capability | Goal |
|---|---|---|
| Anonymous internet client | any HTTP request, any WebSocket, no cookie | get in, or take the server down |
| Signed-in user, honest | normal use | (not an attacker; mistakes: a wrong export, a shared password) |
| Signed-in user, hostile | everything a browser can do: edit the page, the Python in memory, replay or invent any call or request, open sockets | read or write beyond the role, reach another user's data, reach the database or the host, exhaust the server |
| Hostile page of another site | makes a victim's browser send requests | CSRF, cross-site WebSocket |
| Publisher (a desktop user who publishes the base) | decides the whitelist | (trusted, but can publish too much: see 6) |
| Operator / database administrator | installs, configures, owns the database | (trusted) |
| Network attacker | sees or changes traffic between browser and proxy | steal a cookie or a password |

Out of scope: a compromised operator or database, a compromised host or container runtime, a malicious desktop user publishing a base on purpose, denial of service by volume at the network layer (the proxy and the host's firewall own that).

## 3. Trust boundaries and data flows

```
 [Browser: untrusted] --1 HTTPS--> [Caddy] --2 HTTP, loopback or private network--> [Server process: trusted]
                                                                                        |3 per-user data process
                                                                                        |   (worker, user's own DB login or the service account)
                                                                                        +--4--> [Database: operator's, authoritative for rights]
                                                                                        +--5 DevTools, internal network--> [Chromium sidecar: no network, no secret]
 [Published base file] --6 read-only--> [Server process]        [Audit log] <--7 append-- [Server process]
```

1. Browser to proxy: TLS. The browser is hostile: every byte (HTTP, WebSocket JSON) is validated again on the server.
2. Proxy to server: trusted only for `X-Forwarded-*` when `--trustProxy true`; the server answers only the configured Host names.
3. Server to its data process: the per-session `Session` over the published base; calls go through the class of the channel (`channels.ts`), then `authorize.ts`, then the argument validators of the desktop (`ipc-validate.ts`).
4. Data process to database: the database enforces grants and row-level security for database accounts; for application accounts the service account's grants apply to everyone and BaseCraft's roles stand in front.
5. Server to Chromium: the PDF job; the page is a virtual origin with no network, no script, a policy of `default-src 'none'`.
6. The base file is written by the desktop, read by the server at start (the whitelist is parsed strictly; a base that does not parse stops the start).
7. Audit lines are JSON, one per event; names are escaped by `JSON.stringify`.

Data flows that cross a boundary carry: credentials (login form to the server, once, then never again), calls and replies (JSON over the socket), downloads (HTTP, `attachment`, `sandbox`), HTML of a report (browser to server to Chromium, returned as a PDF).

## 4. STRIDE

| # | Threat | Mitigation in the product | Test | Residual risk |
|---|---|---|---|---|
| **S** Spoofing | | | | |
| S1 | Guess or brute-force a password | scrypt hashes; throttle: 10 attempts per address a minute, 5 per (account, network) then a 5 min lock, doubling delay per account, 8 logins at once; one answer for every cause (no account enumeration); constant-time verify with a dummy hash | attack: login | A distributed guesser with many networks is slowed to about one attempt a minute per account, not stopped. Use long passwords; put a WAF or fail2ban on the audit log. |
| S2 | Steal or forge a session | 32 random bytes, HttpOnly, SameSite=Strict, `__Host-` and Secure behind TLS, new id at every sign-in (no fixation), logout and expiry end sockets and data process, idle 30 min and absolute 12 h | attack: cookies | A stolen cookie works until it expires or the user logs out. TLS is the operator's. |
| S3 | Sign in with a database login that is too powerful | database mode signs in any login the database accepts | docs | **Operator**: do not let `postgres` or `sa` log in; use logins meant for the web. |
| S4 | Cross-site request or socket from another site | Origin must equal Host for every POST and for the upgrade; JSON content type only; SameSite=Strict | attack: CSRF | none known |
| **T** Tampering | | | | |
| T1 | Write beyond the role: other tables, rows, columns | per-call authorization from the whitelist (table rights per role, forms' rights as a boundary); key columns are not changeable; the database's grants and row-level security apply to its own logins | attack: tampered arguments, channels | With application accounts the service account's grants apply to all: scope them in the database. Column lists (version 2 whitelist) limit what a browser may write through the data calls; they do not limit action queries or data macros, which act with their designer's power. |
| T2 | Free SQL, subqueries, domain functions in a where or filter | free SQL refused in every channel; `screenText` parses the text with the engine's own parser and refuses a subquery or a domain function in the tree (and a text that does not parse), so the screen and the engine cannot read a text two ways; the compiler reads only the source's own columns. The domain functions a published form or report calls (`DLookup`, `DCount`…) are their own channel (`domainRun`): the domain must be a table or saved query the account may read (else the answer of a name that does not exist), and its expression and criterion pass `screenText` | attack: free SQL, a domain function naming a table of another role | The screen reads the text once, after the validators' length limits (65,536 characters for a where or a criterion, 20 filters), so its time follows the length; the compiler is the second line, fuzzed in `screen-fuzz.test.ts`. |
| T3 | Run an action query or a macro beyond the role | an action query must be published, of kind action, with the role; options of the run are the server's (no replace-table, no skip-failures); `db.execute(name)` is the same call | attack: action queries | An action query keeps its designer's power: its roles are the privilege. |
| T4 | Tamper with the base file or the whitelist | read-only volume; strict parser; the closure check refuses a whitelist that names something that is not there or a form that needs something unpublished | unit | Whoever can write the file is the operator. |
| T5 | Python, macros and form rules edited in the browser | none can be trusted: rules that must hold belong in the database or the whitelist (documented) | docs | By design. |
| T6 | Formula injection in exports | CSV, XML, HTML cells starting with `= + - @` TAB CR get an apostrophe (`exportFormulaGuard`) | unit, e2e | XLSX cells are typed, not formulas. |
| **R** Repudiation | | | | |
| R1 | A user denies a write or a download | audit line per sign-in, failure, logout, refusal, write (table, row references, never values), export, PDF, rate limit | attack: every refusal asserts its line | The log is on the server's disk: ship it off the machine if it must be tamper-evident. Refusals repeated within 10 s are written once; past ten a minute, the refused sign-ins of one address are one summary line (`audit.summary`). |
| R2 | Forge a line in the log | JSON escaping; no raw newlines; names cut to 200 characters | unit | none known |
| **I** Information disclosure | | | | |
| I1 | Learn that an object exists | a name outside the whitelist or not allowed for the account answers the same `notFound` as one that does not exist | attack: channels | The text of a published query (and the table names inside it) is returned to accounts that may open it. |
| I2 | Read other users' rows | the user's own database login (database accounts) and row-level security | g2, g4 e2e | With application accounts, rows are as visible as the service account allows. |
| I3 | Read columns the report hides | not a boundary: any account that may read a table reads all its columns through the datasheet calls; an export only drops the columns the report does not read | docs, attack: exports | Hide columns with a grant or a view in the database. |
| I4 | Errors carry host names, SQL, paths | the browser gets a `bc:` code; driver detail stays in the log (`failure()`) | unit | none known |
| I5 | Read server files through static routes or attachments | path resolution and realpath checks inside the two folders; attachment route only for published tables, downloaded as `application/octet-stream` with `sandbox` | attack: static, attachments | none known |
| I6 | Credentials in logs, process list, base file | passwords only in the environment or a 0600 file, never on the command line, never in the audit log | attack: no secret in the audit log | The environment of the process is visible to root. |
| I7 | PDF job reaches the network or files | Chromium runs the document in a virtual origin, scripts off, every request not for the document or a font refused, `file://` refused, a sidecar with no network or secret | attack: PDF | The HTML comes from the browser, so it is hostile input: before Chromium the server strips scripts, frames, objects, embeds, links, base, meta refresh, `on*` attributes and every URL that leaves the document (`sanitizeReportHtml`, with the size and picture caps). Residual: that cleaning is pattern-based, not an HTML parser; the real barrier stays Chromium's lockdown (virtual origin, `default-src 'none'`, no script, no network). The user can still make a PDF of text they typed themselves: nothing of the server is in the page. The cleaning takes time in proportion to the document (16 MB: under a second on the main thread, under 0.8 s on the slowest of ten hostile texts, measured with 16 MB; a dense 200-page report is about 13 MB and 0.15 s). |
| I8 | Read a file of the server's disk through a linked file of a published base | the separate server reads no linked text, Excel, Access or SQLite file, and a BaseCraft data file only when its real path is in the folder of the served base or below it (checked by its header, at every use, `..` and links out refused): the whitelist check refuses to start on a published table linked to anything else, and on a published query, form, report or macro that reads one, and the data session opens no other link | unit: closure check, session (a `..` path, a directory link, a folder replaced while serving, an unlinked base) | A data file in the served folder is as readable as before: keep that folder to the base and its data files. Serve on the network keeps its linked files: section 9. |
| **D** Denial of service | | | | |
| D1 | Take the process down with one request | uncaught errors end the process by design (the supervisor restarts it), so request targets that are not URLs and frames that are not messages are rejected before any check | attack: malformed requests | A bug that throws elsewhere restarts the server and drops every session. |
| D2 | Flood of calls, downloads, logins, sockets, pings, unread answers | token bucket per login (50 a second, burst 100), 32 pending calls per socket, 10 sockets per login, 3 logins per account, 30 downloads a minute and 4 at once per login, one build at a time per account, 2 PDFs and 4 exports at once, login throttle, header and request timeouts, 1 MB frames; `ws` 8.23.1 or later (unanswered pings no longer pile up); memory bounded by admission: 96 MB in all and 32 MB per account for what waits to be sent, a call that could fill it waits before it is computed (counted for its expected size; under 256 KB it only waits for its account's share), no answer larger than 32 MB (counted while the rows are read; the browser asks again in halves), answers leave in 32 KB slices (each given when the last was taken), a connection that takes no slice for 60 s is closed and nothing else closes a connection; no path of the server in any answer to a browser | attack: rate limits, unread answers, slow readers | Volume at the network layer is for the proxy and firewall. A reader that takes a byte a second keeps its own account's share busy, no one else's. A few hostile accounts can still make honest ones wait for their turn on large pages; their small calls are never held. |
| D3 | Heavy work: huge exports, pages, documents, deep JSON | row and byte caps on exports, page, byte and picture caps on PDF, 1000 rows a delete, 10 000 rows a page, a call timeout and a memory cap per worker | attack: exports, PDF, tampering | A few accounts can still fill the memory budget: `maxSessions x workerMemoryMb` must fit the container. |
| D4 | Fill the disk with log lines | refusal, block and limit lines repeated within 10 s are written once | attack | The file is rotated by the server (10 MB, 5 files by default); refused sign-ins are limited to 10 a minute per address and 60 a minute in all, the rest counted in `audit.summary` lines. A signed-in account's own refusals are never summed: it can push older lines out in about an hour (ship the log). |
| **E** Elevation of privilege | | | | |
| E1 | A role that is too wide in the whitelist | the dialog lists roles and warns when an action query is wider than the tables it writes | docs | **Publisher**: "Add required" gives each missing dependency to every signed-in account; narrow it before publishing. |
| E2 | Escape the Python or macro sandbox into the server | Python runs in the user's browser, not on the server; macros convert to channel calls like any other | n/a | The server never runs user code. |
| E3 | Escape the container through Chromium | Chromium in its own container, cap-drop ALL, read-only root, no egress | smoke | `--chromiumNoSandbox` is acceptable only there. |
| E4 | Revoked or changed roles keep working | the account is re-read at every call (application accounts and database logins) and the login ends when disabled | unit | database accounts: a role change in the *database* applies to new queries at once, to the BaseCraft roles on the next call |

## 5. Assumptions

- TLS ends at a proxy the operator controls; `--trustProxy true` only behind it.
- One base per server; separate customers mean separate containers, networks and databases.
- The database enforces what must hold whatever the application does.

## 6. Operator and publisher responsibilities

1. Run behind HTTPS; set `publicHost`; keep the server port off the internet.
2. Give the service account (application accounts) only the grants the whole user community should share; use database accounts and row-level security when users differ.
3. Never let a superuser sign in through the web.
4. Review the whitelist before publishing: roles per object, action queries, exports. Narrow what "Add required" added.
5. Size `maxSessions x workerMemoryMb` below the container memory and `max_connections` of the database.
6. Ship the audit log off the machine; rotate it; watch for `login.blocked` and `rate.limited`.
7. Keep the Chromium sidecar isolated; never run the server as root.
8. Back up the users file and the base; rotate the service account's password.

## 7. Residual risks accepted for release 1

- A stolen cookie or an honest user's weak password is the account's access.
- The datasheet calls expose every column of a readable table or query.
- A distributed password guess is slowed, not stopped.
- Rules in Python and macros are advice.
- One process: a bug that throws restarts the server.

## 8. Verification

- `tests/e2e-web/attack.spec.ts`: 16 hostile scenarios on a live PostgreSQL 16 (routes, cookies, CSRF, brute force, every channel class, SQL, argument tampering, action queries, exports, attachments, static paths, Host, rate limits, PDF, malformed requests).
- `scripts/web-load.mjs`: N concurrent sessions (reads, writes, exports): latency and memory (numbers in the Limits section of the operator guide).
- A separate security review of the whole stage G diff, whose findings are fixed or listed above.

## 9. Desktop-served mode (G8)

BaseCraft Desktop can serve its open base (File > Serve on the network). Differences from the server of sections 1 to 8; everything else (whitelist, `authorize.ts`, audit, throttles, CSP, sessions, origin checks) is the same code.

| Topic | Rule |
|---|---|
| Process | The web server runs in the desktop's main process; browser sessions share the desktop's data process (one writer, one queue). No per-user process isolation: a defect in the guard layer is a defect in the desktop. The guard layer and the channel classes are the boundary, as before. |
| Writes | A local SQLite base is writable by browsers, within the whitelist (table rights, forms' rights, roles). Design channels are refused. A browser's Stop (`interrupt`) is a no-op and cannot cancel the desktop's own query. A browser write on a whitelisted local table fires that table's data macros, which run with the desktop's rights and can write (CreateRecord) to tables outside the whitelist: review data macros before serving. Serving is refused while the base's active content is not enabled on the desktop, and the browsers follow a later disabling. A `.basecraftr` base can serve (its list is in the file). A browser cannot close, open or alter the base file. |
| Exposure | Binds `127.0.0.1` unless the user picks *Everyone on the network*. `publicHost` is set to this PC's names and addresses with the port (Host check against DNS rebinding). No dev token. |
| Transport | HTTPS only, TLS 1.2+, ECDSA P-256 self-signed certificate made by the app (398 days, renewed at start under 30 days, names and addresses of this PC in its SAN). HSTS is never sent. The cookie is `__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`. Trust is the user's: fingerprint in the panel. |
| Secrets | Private key and users file in the user's data folder. The key file is created empty and restricted first (POSIX mode 0600; Windows: inheritance removed, only the current user's SID granted, serving refused if that fails), then written. Changing a password or roles, disabling or removing an account ends its sessions at once. Passwords scrypt-hashed, never logged. Audit lines never hold a password. |
| Accounts | BaseCraft accounts of the machine, managed only from the desktop panel (the panel's channels are in the REFUSED class for browsers). Login throttling, per-account limits and session limits as in section 4. |
| Credentials | Linked server tables are read with the logins the desktop already holds: a browser account acts with the desktop user's database rights on those tables. Publish only what that login may expose. |
| Linked files | Tables linked to text, Excel, Access, SQLite or BaseCraft files are read from the desktop PC as in its own window: they are the owner's files, in a base whose content the owner enabled. Publish only what every account may see. (The separate server refuses them: I8.) |
| Residual | A slow or hostile (but signed-in) browser can delay the desktop's own calls (one shared queue; call rate limits apply, but there is no per-call timeout: a local query cannot be cancelled from outside, only Stop on the desktop ends it). The machine's firewall decides who can reach the port. A self-signed certificate relies on the user checking the fingerprint. |

### Rights over the data (0.9.3)

The Publish for web dialog sets, per table, the roles that may add, change and delete and, optionally, the columns a browser may write (`writeColumns`, whitelist version 2: an older server stops on it rather than serve wider). Default: read only. The server enforces what is ticked at every write channel, before the data process: table rights, then the forms' rights as a boundary, then the column list (for a record saved through a query, by the origin of each column). Tested by direct calls (tests/e2e-web/rights.spec.ts and src/server/authorize.test.ts): change without add, one column only, a key, a query with a calculated column, the roles withdrawn while a page is open, the socket without the page. Accepted: rights are per table, not per record (a form's filter is no boundary); action queries and data macros run with their designer's power; the separate server writes no local table (the file is read-only).
