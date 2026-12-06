-- Help Desk: the PostgreSQL side of the sample web application (samples/web-app/README.md).
-- Run it as the owner of an empty database. It deliberately has NO CHECK or NOT NULL beyond the keys: the rules live in the BaseCraft front end,
-- and "Publish for web > Database constraints..." generates the script that copies them here.
DROP TABLE IF EXISTS hd_tickets, hd_customers;
CREATE TABLE hd_customers (
  id serial PRIMARY KEY,
  name varchar(80),
  email varchar(120)
);
CREATE TABLE hd_tickets (
  id serial PRIMARY KEY,
  customer_id integer REFERENCES hd_customers (id),
  title varchar(120),
  status varchar(10) DEFAULT 'open',
  priority smallint DEFAULT 2,
  internal_note text,
  opened date DEFAULT current_date
);
INSERT INTO hd_customers (name, email) VALUES ('Acme Bakery', 'bob@acme.example'), ('Blue Harbour', 'ana@blue.example'), ('Corner Books', NULL);
INSERT INTO hd_tickets (customer_id, title, status, priority, internal_note, opened) VALUES
  (1, 'Printer jams on every page', 'open', 1, 'VIP: call back today', '2026-11-20'),
  (1, 'Invoice shows the wrong VAT', 'pending', 2, 'waiting for the accountant', '2026-10-02'),
  (2, 'Cannot sign in', 'open', 1, NULL, '2026-11-28'),
  (2, 'Feature request: dark mode', 'pending', 3, 'low value', '2026-09-15'),
  (3, 'Thanks, all fixed', 'closed', 3, NULL, '2026-08-01');
