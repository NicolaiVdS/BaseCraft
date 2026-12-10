# Queries for an Access user

A BaseCraft query is written in the same SQL as Access (the Jet / ACE dialect) and built in the same grid. This page says what works as in Access, what differs, and what is refused. Every example below was run on BaseCraft with these three small tables:

| Customers | | | | Orders | | | | Suppliers | |
|---|---|---|---|---|---|---|---|---|---|
| ID | Name | City | Total | OrderID | CustomerID | Amount | OrderDate | Name | City |

(Customers: Ada and Bruno in Paris, Chloe in Lyon, Dev in Nice. Orders: Ada 120 and 30, Bruno 80, Chloe 200. Suppliers: Acme in Lyon, Zed in Rome.)

## What works as in Access

**Joins.** `INNER JOIN`, `LEFT JOIN` and `RIGHT JOIN`, in the grid or in SQL view, with the brackets and the `Table.Field` form you know.

```sql
SELECT Customers.Name, Orders.Amount
FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
WHERE Orders.Amount > 50 ORDER BY Customers.Name
```

gives Ada 120, Bruno 80, Chloe 200. The customers who ordered nothing:

```sql
SELECT Customers.Name FROM Customers
LEFT JOIN Orders ON Customers.ID = Orders.CustomerID
WHERE Orders.OrderID IS NULL
```

gives Dev. A join can mix local tables, linked files and server tables in one query.

**Totals.** `Sum`, `Count`, `Avg`, `Min`, `Max`, `First`, `Last`, `StDev` and the rest, with `GROUP BY` and `HAVING`:

```sql
SELECT Customers.City, Sum(Orders.Amount) AS Total, Count(*) AS N
FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
GROUP BY Customers.City HAVING Sum(Orders.Amount) > 100
```

gives Lyon 200 (1 order) and Paris 230 (3 orders).

**Crosstab.** `TRANSFORM ... PIVOT`, with the column headings read from the data:

```sql
TRANSFORM Sum(Orders.Amount)
SELECT Customers.Name
FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
GROUP BY Customers.Name
PIVOT Format(Orders.OrderDate, "yyyy")
```

gives one row a customer and the columns 2025 and 2026 (Ada: 120 and 30; Bruno: empty and 80; Chloe: empty and 200).

**Union.** `UNION` removes the duplicate rows, `UNION ALL` keeps them, and `ORDER BY 2` sorts by the second column:

```sql
SELECT Name, City FROM Customers UNION SELECT Name, City FROM Suppliers ORDER BY 2
```

**Subqueries.** `IN`, `EXISTS`, `ANY`, `ALL`, a subquery as a value, a correlated subquery and a subquery in the `FROM` clause (with an alias):

```sql
SELECT Name FROM Customers WHERE ID IN (SELECT CustomerID FROM Orders WHERE Amount > 100)
SELECT Name FROM Customers AS C WHERE (SELECT Count(*) FROM Orders WHERE CustomerID = C.ID) > 1
SELECT T.City, T.N FROM (SELECT City, Count(*) AS N FROM Customers GROUP BY City) AS T WHERE T.N > 1
```

give Ada and Chloe; Ada; and Paris 2.

**Unique Values and Unique Records.** The query property sheet has both, and ticking one clears the other, as in Access. `DISTINCT` (Unique Values) removes the rows that repeat the same values. `DISTINCTROW` (Unique Records) tells records apart by the records themselves, never by their values, and only matters when the query joins tables and the select list names some of them but not all:

```sql
SELECT DISTINCT    Customers.City FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
SELECT DISTINCTROW Customers.City FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
```

The first gives Lyon and Paris. The second gives Paris, Paris and Lyon: one row for each customer that has an order (Ada has two orders and counts once). With one table, or with every table named, or with `GROUP BY`, `DISTINCTROW` changes nothing, as in Access. These results were compared with Access (see the changes of 0.9.3).

**`TOP`.** `TOP n` and `TOP n PERCENT`, with the sort that decides which rows come first:

```sql
SELECT TOP 2 Name, Amount FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID ORDER BY Amount DESC
```

**Parameters.** A `PARAMETERS` line declares them, or a name in brackets that is not a field asks for it: the *Enter Parameter Value* box opens when the query runs, and also when a form, a report, an export or a macro uses it. *Parameters* in Query Design opens the *Query Parameters* box, which declares their types.

```sql
PARAMETERS MinAmount Currency;
SELECT Customers.Name, Orders.Amount
FROM Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
WHERE Orders.Amount >= [MinAmount]
```

With `MinAmount` = 100 this gives Ada 120 and Chloe 200. Run from code without a value, it fails with a missing-parameter error instead of guessing.

**Access functions and operators.** `IIf`, `Format`, `Nz`, `DateAdd`, `Like "A*"` and `Like "B?uno"`, `Between ... And`, `#1/1/2026#` dates (month first; a date that cannot be read month first, such as `#21/10/2026#`, is read day first), the domain functions (`DLookup`, `DSum`...), and the other functions listed in [expressions.md](expressions.md) work in a query as they do in a form or a report, with the same answers.

**Action queries.** Append (`INSERT INTO ... SELECT`), Update, Delete and Make-Table (`SELECT ... INTO`), each asking you to confirm (*You are about to append 2 rows. You can't undo this. Continue?*) before it runs. They need *Enable Content* in a database received from someone else (see the [README](../README.md#macros-action-queries-and-trusted-folders)).

**Updates through joins.** An `UPDATE` over a join works as in Access: each row of the join is applied in turn, in the order of the child rows, and each `SET` reads the record as the previous rows left it.

```sql
UPDATE Customers INNER JOIN Orders ON Customers.ID = Orders.CustomerID
SET Customers.Total = Customers.Total + Orders.Amount
```

Ada, with two orders, ends at 150 (120 + 30); Bruno at 80; Chloe at 200; Dev, with none, stays at 0. The count announced is the number of join rows (4), as in Access. A `DELETE` over a join names the table whose records go: `DELETE Customers.* FROM Customers LEFT JOIN Orders ON ... WHERE Orders.OrderID IS NULL` deletes Dev only. `DELETE Customers.Name, Customers.City FROM ...` is refused, as in Access: write `Customers.*`.

**Editing the result.** A select query over joined tables can be edited in its datasheet when Access would allow it. A totals query, `DISTINCT`, `UNION` and a crosstab cannot: their rows are computed, and *This source is not updatable* says so.

## The order of the rows without a sort

<!-- TO CONFIRM (the batch on the order of rows is still being finished) -->
A query with no `ORDER BY` shows its rows in the order of the table, as Access does: `SELECT Name FROM Customers` gives Ada, Bruno, Chloe, Dev, and the join above gives each customer's orders one after the other. Only a sort (`ORDER BY`, or *Sort Ascending* / *Sort Descending* in the datasheet) is a promise about the order: if a report or a macro depends on it, sort.
<!-- /TO CONFIRM -->

## What differs from Access

- **DISTINCTROW on a server table.** PostgreSQL and SQL Server have no such word: the query is sent without it and gives every row.
- **A query saved by BaseCraft before 0.9.3 with Unique Values ticked** holds a real `DISTINCT`: it cannot be told from one written as `DISTINCT`, and keeps its rows. Tick *Unique Records* if you meant `DISTINCTROW`. A query imported from Access keeps the text Access saved, and gives Access's rows as soon as 0.9.3 opens the database.
- **`ORDER BY` with a number** sorts by the column of that number, as in Access (it was ignored before 0.9.3). `ORDER BY 1` over a constant column (`SELECT 7 AS a ... ORDER BY 1`) sorts nothing.
- **`CBool` as text.** `CBool(Qty) & "x"` gives `-1x` where Access gives `Truex` (`Vrai` in a French Access): the text of the result is the number. A Yes/No field joined to a text gives `-1` in both. In arithmetic, comparisons and totals it gives the same as Access.
- **A date that does not exist** (`31/02/2026` in a criterion) is refused. Access silently reads it as a division.
- **`WITH OWNERACCESS OPTION`** is accepted and has no effect.

## What is refused

A query accepts a `SELECT` (with `TRANSFORM` for a crosstab), `INSERT INTO ... SELECT`, `UPDATE`, `DELETE` and `SELECT ... INTO`. The rest is refused with a message that names the problem:

- Data-definition statements typed as a query (`CREATE TABLE`, `ALTER TABLE`, `DROP`): *Statement not allowed: only Select, Append, Update, Delete and Make-Table queries are accepted.* Build tables in Table Design, or with the [command line](command-line.md).
- Syntax of other databases that Access does not have either: `FULL JOIN`, `LIMIT`, window functions (`ROW_NUMBER() OVER`), `WITH ... AS` (common table expressions), and `IN 'file'` to reach another file. Link the file instead (see [linked-files.md](linked-files.md)).
- A criterion that names a parameter without a value, when run from code with none.

A query on a server, in the server's own language, is a pass-through query (see the [README](../README.md)).
