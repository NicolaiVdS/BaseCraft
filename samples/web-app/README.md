# Sample web application: Help Desk

A small BaseCraft application for the web, used by `docs/web.md` and by the web end-to-end test (`tests/e2e-web/g6.spec.ts`).

| File | What it is |
|---|---|
| `seed.sql` | The PostgreSQL tables (`hd_customers`, `hd_tickets`) and a few rows. It has no CHECK or NOT NULL beyond its keys on purpose: see step 4. |
| `build-sample.ts` | Builds `helpdesk.basecraft` (the design) and `helpdesk.basecraftr` (the published copy) linked to that database. |
| `webapp.json` | The whitelist written by "Publish for web": which forms, report, module, tables and queries a browser may use, and for whom. |

The base is written as an Access user would write it, so that the readiness report has something to say: a Python module that runs SQL text (`db.execute("UPDATE ...")`, one with a `[Forms]![F_Tickets]![customer_id]` reference), a form whose record source is SQL text, and a report that lets CSV and Excel exports out while its table also holds an internal note it never shows.

## Try it

```sh
# 1. an empty PostgreSQL database, any owner
export BASECRAFT_WEB_PG_URL=postgresql://postgres:secret@127.0.0.1:5432/helpdesk

# 2. build the base (from a checkout of BaseCraft, after npm ci)
node scripts/run-ts.mjs samples/web-app/build-sample.ts ./helpdesk
#    add --convert to apply the one-click conversions first (step 3 done by the tool)

# 3. what does the web refuse?
npm run build:web
node out-web/server/main.mjs ready --base ./helpdesk/helpdesk.basecraftr
#    module Form_F_Tickets line 3: sqlText (db.execute("UPDATE hd_tickets SET status = ...
#    form F_Open Record Source: sqlSource (SELECT id, title, status FROM hd_tickets ...
#    report R_Tickets: exportColumns (id, customer_id, internal_note, opened)

# 4. serve it
node out-web/server/main.mjs user add --name agent --roles staff --users ./users.json   # prompts through BASECRAFT_WEB_NEW_PASSWORD
BASECRAFT_WEB_DB_USER=postgres BASECRAFT_WEB_DB_PASSWORD=secret \
  node out-web/server/main.mjs --base ./helpdesk/helpdesk.basecraftr --auth app --users ./users.json
```

On the desktop: open `helpdesk.basecraft`, File > Save As > Publish for web. The "Web readiness report" lists the same findings; "Convert..." previews and applies each one (the SQL becomes a saved query, the code runs it by name, the original lines stay as comments). "Database constraints..." writes the script that copies the front-end rules (Required, validation rules, unique indexes, Limit To List, defaults) into PostgreSQL, for you to review and run.

Before conversion, the "Close pending" button of `F_Tickets` ends with the message "use a saved query"; after it, the tickets are closed. The CSV or Excel export of `R_Tickets` holds `title`, `status` and `priority` only: the columns the report reads.
