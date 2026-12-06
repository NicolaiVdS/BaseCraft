# System tables

Like `MSysObjects` in Access, the tables where a base keeps its own description can be **read** with a query. Type their names in the SQL view (they are not listed in the Navigation Pane or in Show Table, as Access hides its `MSys` objects).

```sql
SELECT name, modified FROM bc_objects WHERE kind = 'query' ORDER BY modified DESC;
SELECT table_name, field_name FROM bc_fields ORDER BY table_name, position;
```

They are read only. No query can write them: INSERT, UPDATE, DELETE and Make Table into a `bc_` name are refused, a query on them is never updatable, and no table, field or object can be named `bc_*`, `bcx_*` or `sqlite_*`. Columns that hold JSON (`props`, `definition`) come back as text.

| Table | Columns | Holds |
|---|---|---|
| `bc_objects` | `kind` (query, form, report, macro, module), `name`, `definition` (JSON), `description`, `nav_group`, `created`, `modified` | the saved objects |
| `bc_tables` | `name`, `props` (JSON) | the table properties (description, validation rule, indexes) |
| `bc_fields` | `table_name`, `field_name`, `position`, `props` (JSON) | the field properties (type, size, format, lookup...) |
| `bc_relations` | `name`, `props` (JSON) | the relationships |
| `bc_links` | `name`, `source_id`, `remote_name`, `props` (JSON) | the linked tables |
| `bc_sources` | `id`, `kind`, `props` (JSON) | the data sources of the links (file path, server parameters; never a password) |
| `bc_meta` | `key`, `value` | the format version, the application version, the base id and its options |

Not readable: `bc_resources` and `bc_attachments` (the images and attached files themselves), `bcx_*` and `sqlite_*`.
