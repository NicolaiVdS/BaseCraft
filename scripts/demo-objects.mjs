// Queries, forms, reports, macros and Python modules of the Summit Cycles demo base (scripts/demo-base.mjs builds it).
import { DATES } from './demo-data.mjs';

// --- Palette and design helpers (same shapes as scripts/sample-base.mjs) ---
export const C = { navy: '#1b2a41', slate: '#324a5f', steel: '#4f6d8a', ice: '#dbe4ee', snow: '#f4f7fa', white: '#ffffff', ink: '#1f2933', muted: '#6b7c8f',
  orange: '#e4572e', green: '#2e8b57', amber: '#f2a541', red: '#c0392b', line: '#c9d4df', paleRed: '#fdecea', paleGreen: '#e6f4ea', paleAmber: '#fff4e0' };
const cm = (x) => Math.round(x * 567);
const FONT = 'Inter';
const ctl = (kind, name, left, top, width, height, props = {}, children) => ({ kind, name, left: cm(left), top: cm(top), width: cm(width), height: cm(height), props, ...(children ? { children } : {}) });
const label = (name, left, top, width, caption, extra = {}) => ctl('label', name, left, top, width, 0.55, { Caption: caption, FontName: FONT, FontSize: 9, ForeColor: C.muted, ...extra });
const box = { FontName: FONT, FontSize: 10, ForeColor: C.ink, BackColor: C.white, BorderStyle: 'solid', BorderColor: C.line };
const ro = { Locked: true, BackColor: C.snow };
const words = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2');
/** A bound control with its label above it. `o.kind`, `o.name`, `o.props`; caption defaults to the field's words. */
const field = (src, left, top, width, o = {}, caption = words(src)) => {
  const name = o.name ?? `${o.kind === 'comboBox' ? 'cbo' : o.kind === 'listBox' ? 'lst' : 'txt'}${src.replace(/[^A-Za-z0-9]/g, '')}`;
  return ctl(o.kind ?? 'textBox', name, left, top + 0.55, width, o.height ?? 0.65, { ...(src.startsWith('=') || src === '' ? (src ? { ControlSource: src } : {}) : { ControlSource: src }), ...box, ...o.props },
    [label(`lbl${name.slice(3)}`, left, top, width, caption)]);
};
const combo = (src, left, top, width, rowSource, widths, caption, props = {}) => field(src, left, top, width, { kind: 'comboBox',
  props: { RowSourceType: 'tableQuery', RowSource: rowSource, ColumnCount: widths.split(';').length, ColumnWidths: widths, BoundColumn: 1, LimitToList: true, ...props } }, caption);
/** A combo box over a value list; `pairs` lists code;text pairs and shows only the text. */
const valueCombo = (src, left, top, width, values, caption, { pairs = false, ...props } = {}) => field(src, left, top, width, { kind: 'comboBox',
  props: { RowSourceType: 'valueList', RowSource: values, ColumnCount: pairs ? 2 : 1, ...(pairs ? { ColumnWidths: '0;2268' } : {}), BoundColumn: 1, LimitToList: true, ...props } }, caption);
const check = (src, left, top, caption) => ctl('checkBox', `chk${src}`, left, top, 0.5, 0.5, { ControlSource: src }, [label(`lbl${src}`, left + 0.7, top - 0.02, 4.2, caption, { ForeColor: C.ink, FontSize: 10 })]);
const button = (name, left, top, width, caption, onClick, color = C.orange, extra = {}) =>
  ctl('commandButton', name, left, top, width, 0.9, { Caption: caption, FontName: FONT, FontSize: 10, FontWeight: 'bold', ForeColor: C.white, BackColor: color, BorderStyle: 'transparent', Shape: 'rounded', OnClick: onClick, ...extra });
const run = (...items) => ({ embedded: { formatVersion: '1.0', items } });
const act = (action, args = {}) => ({ k: 'action', action, args });
const iff = (cond, items, otherwise) => ({ k: 'if', branches: [{ cond, items }], ...(otherwise ? { else: otherwise } : {}) });
const sub = (name, items) => ({ k: 'submacro', name, items });
const title = (caption, width, subtitle) => [
  ctl('label', 'lblTitle', 0.6, 0.3, width - 1.2, 1, { Caption: caption, FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.white }),
  ...(subtitle ? [ctl('label', 'lblSubtitle', 0.6, 1.3, width - 1.2, 0.6, { Caption: subtitle, FontName: FONT, FontSize: 10, ForeColor: C.ice })] : []),
];
const header = (h, controls) => ({ kind: 'formHeader', height: cm(h), props: { Visible: true, BackColor: C.navy }, controls });
const footer = (h, controls = []) => ({ kind: 'formFooter', height: cm(h), props: { Visible: true, BackColor: C.ice }, controls });
const detail = (h, controls, back = C.snow, extra = {}) => ({ kind: 'detail', height: cm(h), props: { BackColor: back, ...extra }, controls });
const formDoc = (source, width, sections, props = {}) => ({ formatVersion: '1.0', recordSource: source, props: { Width: cm(width), RecordSelectors: false, ...props }, sections });
const table = (name) => ({ kind: 'table', name });
const query = (name) => ({ kind: 'query', name });
const form = (name, description, doc) => ({ op: 'form.create', name, layout: 'doc', description, doc });
/** Column headings of a continuous form: [caption, left, width, right-aligned?]. */
const heads = (top, cols, color = C.ice) => cols.map(([c, l, w, right], i) => ctl('label', `hdr${i}`, l, top, w, 0.55, { Caption: c, FontName: FONT, FontSize: 9, FontWeight: 'bold', ForeColor: color, ...(right ? { TextAlign: 'right' } : {}) }));
/** One cell of a continuous form row. */
const cell = (name, src, left, width, props = {}) => ctl('textBox', name, left, 0.08, width, 0.62, { ControlSource: src, ...box, BorderStyle: 'transparent', BackStyle: 'transparent', ...props });
const fc = (...rules) => JSON.stringify(rules);
const hidden = (name, src) => ctl('textBox', name, 0, 0, 0.3, 0.3, { ControlSource: src, Visible: false });
const subform = (name, left, top, width, height, source, master, child = master, extra = {}) =>
  ctl('subform', name, left, top, width, height, { SourceObject: source, ...(master ? { LinkMasterFields: master, LinkChildFields: child } : {}), BorderStyle: 'solid', BorderColor: C.line, ...extra });
const chart = (name, left, top, width, height, o) => ctl('chart', name, left, top, width, height, {
  ChartType: o.type, ChartSource: query(o.source), ChartAxis: [o.axis], ...(o.legend ? { ChartLegend: o.legend } : {}), ChartValues: o.values.map((field) => ({ field, agg: o.agg ?? 'sum' })),
  HasTitle: true, ChartTitle: o.title, HasLegend: !!(o.legend || o.values.length > 1 || o.showLegend), HasAxisTitles: false, ChartBackStyle: 'normal', ChartBackColor: C.white,
  ChartBorderStyle: 'solid', ChartBorderColor: C.line, TitleFontName: FONT, TitleFontSize: 12, TitleFontColor: C.navy, ...(o.format ? { AxisFormat: o.format } : {}),
  ...(o.series ? { ChartSeries: o.series } : {}), ...(o.link ? { LinkMasterFields: o.link[0], LinkChildFields: o.link[1] } : {}), ...o.extra });
const tabs = (name, left, top, width, height, pages, children) => ctl('tabControl', name, left, top, width, height, { Pages: pages, FontName: FONT, FontSize: 10 }, children);
const onPage = (page, c) => ({ ...c, props: { ...c.props, PageIndex: page } });
const customerName = 'IIf([CustomerType]="Store",[StoreName],[FirstName] & " " & [LastName])';
const money = { Format: 'currency', TextAlign: 'right' };
const money0 = { Format: 'currency', DecimalPlaces: '0', TextAlign: 'right' };
const pct = { Format: 'percent', DecimalPlaces: '1', TextAlign: 'right' };

// --- Queries saved through the CLI (select and union) ---
export const QUERIES = [
  ['qryProductCatalog', 'Products with category, subcategory and model', `SELECT Products.ProductID, Products.ProductNumber, Products.ProductName, ProductSubcategories.CategoryID, ProductCategories.CategoryName,
    ProductSubcategories.SubcategoryName, ProductModels.ModelName, Products.Color, Products.Size, Products.StandardCost, Products.ListPrice, [ListPrice]-[StandardCost] AS Margin,
    Products.MakeFlag, Products.FinishedGoods, Products.ReorderPoint, Products.SafetyStockLevel, Products.Discontinued
    FROM ((Products LEFT JOIN ProductSubcategories ON Products.SubcategoryID = ProductSubcategories.SubcategoryID) LEFT JOIN ProductCategories ON ProductSubcategories.CategoryID = ProductCategories.CategoryID)
    LEFT JOIN ProductModels ON Products.ProductModelID = ProductModels.ProductModelID`],
  ['qryStockOnHand', 'Units in stock per product, all locations', 'SELECT ProductInventory.ProductID, Sum(ProductInventory.Quantity) AS OnHand FROM ProductInventory GROUP BY ProductInventory.ProductID'],
  ['qryProductList', 'Product catalog with stock on hand', `SELECT qryProductCatalog.ProductID, qryProductCatalog.ProductNumber, qryProductCatalog.ProductName, qryProductCatalog.CategoryID, qryProductCatalog.CategoryName,
    qryProductCatalog.SubcategoryName, qryProductCatalog.ModelName, qryProductCatalog.Color, qryProductCatalog.Size, qryProductCatalog.StandardCost, qryProductCatalog.ListPrice,
    qryProductCatalog.Margin, qryProductCatalog.ReorderPoint, qryProductCatalog.Discontinued, Nz([OnHand],0) AS Stock
    FROM qryProductCatalog LEFT JOIN qryStockOnHand ON qryProductCatalog.ProductID = qryStockOnHand.ProductID`],
  ['qryProductSuppliers', 'Who sells us each product', `SELECT ProductVendors.ProductID, ProductVendors.VendorID, Vendors.VendorName, ProductVendors.StandardPrice, ProductVendors.AverageLeadTime, ProductVendors.MinOrderQty
    FROM ProductVendors INNER JOIN Vendors ON ProductVendors.VendorID = Vendors.VendorID`],
  ['qryReorderList', 'Active products below their reorder point, with their suppliers', `SELECT qryProductList.ProductID, qryProductList.ProductNumber, qryProductList.ProductName, qryProductList.CategoryName,
    qryProductList.Stock, qryProductList.ReorderPoint, [ReorderPoint]-[Stock] AS Shortfall, qryProductSuppliers.VendorName, qryProductSuppliers.StandardPrice, qryProductSuppliers.AverageLeadTime
    FROM qryProductList LEFT JOIN qryProductSuppliers ON qryProductList.ProductID = qryProductSuppliers.ProductID
    WHERE qryProductList.Stock < qryProductList.ReorderPoint AND qryProductList.Discontinued = False`],
  ['qrySalesLines', 'Every line of every valid order (not rejected or cancelled), with its amounts', `SELECT SalesOrders.SalesOrderID, SalesOrders.OrderNumber, SalesOrders.OrderDate,
    Year([OrderDate]) AS OrderYear, Month([OrderDate]) AS OrderMonth, SalesOrders.OnlineOrder, SalesOrders.CustomerID,
    Customers.CustomerType, SalesOrders.TerritoryID, Territories.TerritoryName, Territories.Region, SalesOrders.SalesPersonID,
    SalesOrderDetails.ProductID, Products.ProductName, ProductSubcategories.SubcategoryName, ProductCategories.CategoryName, SalesOrderDetails.OrderQty,
    SalesOrderDetails.UnitPrice, SalesOrderDetails.UnitPriceDiscount, SalesOrderDetails.LineTotal, [OrderQty]*[StandardCost] AS LineCost
    FROM (((((SalesOrders INNER JOIN SalesOrderDetails ON SalesOrders.SalesOrderID = SalesOrderDetails.SalesOrderID) INNER JOIN Customers ON SalesOrders.CustomerID = Customers.CustomerID)
    INNER JOIN Territories ON SalesOrders.TerritoryID = Territories.TerritoryID) INNER JOIN Products ON SalesOrderDetails.ProductID = Products.ProductID)
    LEFT JOIN ProductSubcategories ON Products.SubcategoryID = ProductSubcategories.SubcategoryID) LEFT JOIN ProductCategories ON ProductSubcategories.CategoryID = ProductCategories.CategoryID
    WHERE SalesOrders.StatusID Not In (4,6)`],
  ['qrySalesByMonth', 'Sales, margin and units per month (totals in a derived table, then the month label)', `SELECT m.OrderYear, m.OrderMonth,
    Format(DateSerial([OrderYear],[OrderMonth],1),"yyyy-mm") AS YearMonth, m.Sales, m.GrossMargin, m.Units
    FROM (SELECT qrySalesLines.OrderYear, qrySalesLines.OrderMonth, Sum(qrySalesLines.LineTotal) AS Sales, Sum([LineTotal]-[LineCost]) AS GrossMargin,
    Sum(qrySalesLines.OrderQty) AS Units FROM qrySalesLines GROUP BY qrySalesLines.OrderYear, qrySalesLines.OrderMonth) AS m`],
  ['qrySalesByTerritory', 'Sales per region, territory and year', `SELECT qrySalesLines.Region, qrySalesLines.TerritoryName, qrySalesLines.OrderYear, Sum(qrySalesLines.LineTotal) AS Sales,
    Sum(qrySalesLines.OrderQty) AS Units FROM qrySalesLines GROUP BY qrySalesLines.Region, qrySalesLines.TerritoryName, qrySalesLines.OrderYear`],
  ['qrySalesByCategory', 'Sales per category, subcategory and year', `SELECT qrySalesLines.CategoryName, qrySalesLines.SubcategoryName, qrySalesLines.OrderYear, Sum(qrySalesLines.LineTotal) AS Sales
    FROM qrySalesLines GROUP BY qrySalesLines.CategoryName, qrySalesLines.SubcategoryName, qrySalesLines.OrderYear`],
  ['qryTopProducts', 'The 20 best-selling products', `SELECT TOP 20 qrySalesLines.ProductName, qrySalesLines.CategoryName, Sum(qrySalesLines.OrderQty) AS Units, Sum(qrySalesLines.LineTotal) AS Sales
    FROM qrySalesLines GROUP BY qrySalesLines.ProductName, qrySalesLines.CategoryName ORDER BY Sum(qrySalesLines.LineTotal) DESC`],
  ['qrySalesPerson12M', 'Sales of each sales representative over the last 12 months', `SELECT qrySalesLines.SalesPersonID, Sum(qrySalesLines.LineTotal) AS Sales12M FROM qrySalesLines
    WHERE qrySalesLines.OrderDate >= #${DATES.last12}# AND qrySalesLines.SalesPersonID Is Not Null GROUP BY qrySalesLines.SalesPersonID`],
  ['qrySalesPersonPerformance', 'Quota, sales over the last 12 months and commission of each sales representative', `SELECT SalesPeople.EmployeeID, [FirstName] & " " & [LastName] AS SalesPerson,
    Territories.TerritoryName, Territories.Region, SalesPeople.SalesQuota, SalesPeople.CommissionPct, SalesPeople.Bonus, Nz([Sales12M],0) AS Sales12M,
    Nz([Sales12M],0)/[SalesQuota] AS QuotaPct, Nz([Sales12M],0)*[CommissionPct] AS Commission
    FROM ((SalesPeople INNER JOIN Employees ON SalesPeople.EmployeeID = Employees.EmployeeID) INNER JOIN Territories ON SalesPeople.TerritoryID = Territories.TerritoryID)
    LEFT JOIN qrySalesPerson12M ON SalesPeople.EmployeeID = qrySalesPerson12M.SalesPersonID`],
  ['qryOrderList', 'Order headers with customer, status and total due', `SELECT SalesOrders.SalesOrderID, SalesOrders.OrderNumber, SalesOrders.OrderDate, SalesOrders.DueDate, SalesOrders.ShipDate,
    SalesOrders.StatusID, OrderStatuses.StatusName, SalesOrders.OnlineOrder, SalesOrders.CustomerID, ${customerName} AS CustomerName, Territories.TerritoryName,
    SalesOrders.SubTotal, SalesOrders.TaxAmt, SalesOrders.Freight, [SubTotal]+[TaxAmt]+[Freight] AS TotalDue
    FROM ((SalesOrders INNER JOIN OrderStatuses ON SalesOrders.StatusID = OrderStatuses.StatusID) INNER JOIN Customers ON SalesOrders.CustomerID = Customers.CustomerID)
    LEFT JOIN Territories ON SalesOrders.TerritoryID = Territories.TerritoryID`],
  ['qryOpenOrders', 'Orders not shipped yet', `SELECT qryOrderList.SalesOrderID, qryOrderList.OrderNumber, qryOrderList.OrderDate, qryOrderList.DueDate, qryOrderList.StatusName, qryOrderList.CustomerName,
    qryOrderList.TotalDue FROM qryOrderList WHERE qryOrderList.StatusID In (1,2,3) ORDER BY qryOrderList.OrderDate`],
  ['qryOrdersByDateRange', 'Orders between two dates (asks for them)', `PARAMETERS [Start date] DateTime, [End date] DateTime;
    SELECT qryOrderList.SalesOrderID, qryOrderList.OrderNumber, qryOrderList.OrderDate, qryOrderList.StatusName, qryOrderList.CustomerName, qryOrderList.TerritoryName, qryOrderList.TotalDue
    FROM qryOrderList WHERE qryOrderList.OrderDate Between [Start date] And [End date] ORDER BY qryOrderList.OrderDate`],
  ['qryOrderLinesEdit', 'Order lines for the order form, with their total', `SELECT SalesOrderDetails.SalesOrderDetailID, SalesOrderDetails.SalesOrderID, SalesOrderDetails.ProductID,
    SalesOrderDetails.OrderQty, SalesOrderDetails.UnitPrice, SalesOrderDetails.UnitPriceDiscount, SalesOrderDetails.SpecialOfferID,
    SalesOrderDetails.LineTotal FROM SalesOrderDetails`],
  ['qryInvoiceLines', 'Everything an invoice shows', `SELECT SalesOrders.SalesOrderID, SalesOrders.OrderNumber, SalesOrders.OrderDate, SalesOrders.DueDate, SalesOrders.PurchaseOrderNumber,
    SalesOrders.TaxAmt, SalesOrders.Freight, ShipMethods.ShipMethodName, ${customerName} AS CustomerName, Customers.AccountNumber, Customers.AddressLine,
    [City] & ", " & [StateProvince] & " " & [PostalCode] AS CityLine, Countries.CountryName, Products.ProductNumber, Products.ProductName,
    SalesOrderDetails.OrderQty, SalesOrderDetails.UnitPrice, SalesOrderDetails.UnitPriceDiscount, SalesOrderDetails.LineTotal
    FROM ((((SalesOrders INNER JOIN SalesOrderDetails ON SalesOrders.SalesOrderID = SalesOrderDetails.SalesOrderID) INNER JOIN Products ON SalesOrderDetails.ProductID = Products.ProductID)
    INNER JOIN Customers ON SalesOrders.CustomerID = Customers.CustomerID) LEFT JOIN Countries ON Customers.CountryCode = Countries.CountryCode)
    LEFT JOIN ShipMethods ON SalesOrders.ShipMethodID = ShipMethods.ShipMethodID`],
  ['qryCustomerList', 'Customers with country, territory and sales representative', `SELECT Customers.CustomerID, Customers.AccountNumber,
    IIf([CustomerType]="Store",[StoreName],[Customers].[FirstName] & " " & [Customers].[LastName]) AS CustomerName, Customers.CustomerType, Customers.StoreName,
    Customers.FirstName, Customers.LastName, Customers.AddressLine, Customers.City, Customers.StateProvince, Customers.PostalCode, Countries.CountryName,
    Territories.TerritoryName, Customers.Email, Customers.Phone, Customers.CreditLimit,
    IIf(IsNull([SalesPersonID]),"(online)",[Employees].[FirstName] & " " & [Employees].[LastName]) AS SalesPerson
    FROM ((Customers LEFT JOIN Countries ON Customers.CountryCode = Countries.CountryCode) LEFT JOIN Territories ON Customers.TerritoryID = Territories.TerritoryID)
    LEFT JOIN Employees ON Customers.SalesPersonID = Employees.EmployeeID`],
  ['qryTopCustomers', 'The 25 biggest customers', `SELECT TOP 25 qryCustomerList.CustomerID, qryCustomerList.CustomerName, qryCustomerList.CustomerType, qryCustomerList.TerritoryName, s.Sales
    FROM qryCustomerList INNER JOIN (SELECT qrySalesLines.CustomerID, Sum(qrySalesLines.LineTotal) AS Sales FROM qrySalesLines GROUP BY qrySalesLines.CustomerID) AS s
    ON qryCustomerList.CustomerID = s.CustomerID ORDER BY s.Sales DESC`],
  ['qryCustomerPick', 'Customers for the order form list', 'SELECT qryCustomerList.CustomerID, qryCustomerList.CustomerName, qryCustomerList.City FROM qryCustomerList ORDER BY qryCustomerList.CustomerName'],
  ['qryStoreMailing', 'Store addresses for mailing labels', `SELECT qryCustomerList.StoreName, qryCustomerList.FirstName, qryCustomerList.LastName, qryCustomerList.AddressLine, qryCustomerList.City,
    qryCustomerList.StateProvince, qryCustomerList.PostalCode, qryCustomerList.CountryName FROM qryCustomerList WHERE qryCustomerList.CustomerType = "Store" ORDER BY qryCustomerList.StoreName`],
  ['qryCustomerYearSales', 'Sales per customer and year', `SELECT qrySalesLines.CustomerID, qrySalesLines.OrderYear, Sum(qrySalesLines.LineTotal) AS Sales FROM qrySalesLines
    GROUP BY qrySalesLines.CustomerID, qrySalesLines.OrderYear`],
  ['qryCustomerActivity', 'Order count, last order and revenue per customer', `SELECT SalesOrders.CustomerID, Count(*) AS Orders, Max(SalesOrders.OrderDate) AS LastOrder, Sum(SalesOrders.SubTotal) AS Revenue
    FROM SalesOrders WHERE SalesOrders.StatusID Not In (4,6) GROUP BY SalesOrders.CustomerID`],
  ['qryDormantStores', 'Stores with no order in the last 6 months (subquery)', `SELECT qryCustomerList.CustomerID, qryCustomerList.CustomerName, qryCustomerList.City, qryCustomerList.TerritoryName, qryCustomerList.SalesPerson
    FROM qryCustomerList WHERE qryCustomerList.CustomerType = "Store" AND qryCustomerList.CustomerID Not In (SELECT SalesOrders.CustomerID FROM SalesOrders WHERE SalesOrders.OrderDate >= #${DATES.last6}#)`],
  ['qryCustomersWithoutOrders', 'Customers who never ordered (outer join)', `SELECT qryCustomerList.CustomerID, qryCustomerList.CustomerName, qryCustomerList.CustomerType, qryCustomerList.City, qryCustomerList.Email
    FROM qryCustomerList LEFT JOIN SalesOrders ON qryCustomerList.CustomerID = SalesOrders.CustomerID WHERE SalesOrders.SalesOrderID Is Null`],
  ['qryInventoryValue', 'Stock per location with its value at standard cost', `SELECT Locations.LocationName, Products.ProductNumber, Products.ProductName, ProductInventory.Shelf, ProductInventory.Bin,
    ProductInventory.Quantity, Products.StandardCost, [Quantity]*[StandardCost] AS StockValue
    FROM (ProductInventory INNER JOIN Locations ON ProductInventory.LocationID = Locations.LocationID) INNER JOIN Products ON ProductInventory.ProductID = Products.ProductID`],
  ['qryWorkOrderList', 'Work orders with product, scrap reason and status', `SELECT WorkOrders.WorkOrderID, WorkOrders.ProductID, Products.ProductName, WorkOrders.OrderQty, WorkOrders.ScrappedQty,
    WorkOrders.StartDate, WorkOrders.DueDate, WorkOrders.EndDate, ScrapReasons.ReasonName, Shifts.ShiftName,
    IIf(IsNull([EndDate]),IIf([DueDate]<Date(),"Late","Open"),IIf([EndDate]>[DueDate],"Done late","Done")) AS WorkStatus, DateDiff("d",[StartDate],Nz([EndDate],Date())) AS DaysOpen
    FROM ((WorkOrders INNER JOIN Products ON WorkOrders.ProductID = Products.ProductID) LEFT JOIN ScrapReasons ON WorkOrders.ScrapReasonID = ScrapReasons.ScrapReasonID)
    LEFT JOIN Shifts ON WorkOrders.ShiftID = Shifts.ShiftID`],
  ['qryScrapDetail', 'Work orders that scrapped parts', `SELECT qryWorkOrderList.WorkOrderID, qryWorkOrderList.StartDate, qryWorkOrderList.ProductName, qryWorkOrderList.OrderQty,
    qryWorkOrderList.ScrappedQty, qryWorkOrderList.ReasonName FROM qryWorkOrderList WHERE qryWorkOrderList.ScrappedQty > 0`],
  ['qryScrapByReason', 'Scrapped units per reason', `SELECT ScrapReasons.ReasonName, Count(*) AS WorkOrders, Sum(WorkOrders.ScrappedQty) AS Scrapped
    FROM WorkOrders INNER JOIN ScrapReasons ON WorkOrders.ScrapReasonID = ScrapReasons.ScrapReasonID GROUP BY ScrapReasons.ReasonName`],
  ['qryProductionByMonth', 'Units built and scrapped per month', `SELECT Format([StartDate],"yyyy-mm") AS YearMonth, Sum(WorkOrders.OrderQty) AS Built, Sum(WorkOrders.ScrappedQty) AS Scrapped
    FROM WorkOrders GROUP BY Format([StartDate],"yyyy-mm")`],
  ['qryBillOfMaterials', 'Components of each assembly, with their cost', `SELECT BillOfMaterials.BOMID, BillOfMaterials.AssemblyID, BillOfMaterials.ComponentID, Products.ProductNumber, Products.ProductName,
    BillOfMaterials.PerAssemblyQty, BillOfMaterials.BOMLevel, Products.StandardCost, [PerAssemblyQty]*[StandardCost] AS ExtendedCost
    FROM BillOfMaterials INNER JOIN Products ON BillOfMaterials.ComponentID = Products.ProductID`],
  ['qryVendorPerformance', 'Purchases, receipts and reject rate per vendor', `SELECT Vendors.VendorID, Vendors.VendorName, Vendors.CreditRating, Count(*) AS Lines,
    Sum([OrderQty]*[UnitPrice]) AS Purchased, Sum(PurchaseOrderDetails.ReceivedQty) AS Received, Sum(PurchaseOrderDetails.RejectedQty) AS Rejected,
    IIf(Sum([ReceivedQty])=0,0,Sum([RejectedQty])/Sum([ReceivedQty])) AS RejectRate
    FROM (Vendors INNER JOIN PurchaseOrders ON Vendors.VendorID = PurchaseOrders.VendorID) INNER JOIN PurchaseOrderDetails ON PurchaseOrders.PurchaseOrderID = PurchaseOrderDetails.PurchaseOrderID
    GROUP BY Vendors.VendorID, Vendors.VendorName, Vendors.CreditRating`],
  ['qryVendorProducts', 'Products each vendor sells us', `SELECT ProductVendors.VendorID, Products.ProductNumber, Products.ProductName, ProductVendors.StandardPrice, ProductVendors.AverageLeadTime
    FROM ProductVendors INNER JOIN Products ON ProductVendors.ProductID = Products.ProductID`],
  ['qryPurchaseOrderLines', 'Everything a purchase order shows', `SELECT PurchaseOrders.PurchaseOrderID, PurchaseOrders.OrderDate, PurchaseOrders.Status, PurchaseOrders.Freight, Vendors.VendorName,
    Vendors.AccountNumber, Vendors.City, [Employees].[FirstName] & " " & [Employees].[LastName] AS Buyer, ShipMethods.ShipMethodName, Products.ProductNumber, Products.ProductName,
    PurchaseOrderDetails.OrderQty, PurchaseOrderDetails.UnitPrice, [OrderQty]*[UnitPrice] AS LineTotal, PurchaseOrderDetails.DueDate, PurchaseOrderDetails.ReceivedQty
    FROM ((((PurchaseOrders INNER JOIN Vendors ON PurchaseOrders.VendorID = Vendors.VendorID) INNER JOIN PurchaseOrderDetails ON PurchaseOrders.PurchaseOrderID = PurchaseOrderDetails.PurchaseOrderID)
    INNER JOIN Products ON PurchaseOrderDetails.ProductID = Products.ProductID) LEFT JOIN Employees ON PurchaseOrders.EmployeeID = Employees.EmployeeID)
    LEFT JOIN ShipMethods ON PurchaseOrders.ShipMethodID = ShipMethods.ShipMethodID`],
  ['qryPOLinesEdit', 'Purchase order lines for the PO form', `SELECT PurchaseOrderDetails.PurchaseOrderDetailID, PurchaseOrderDetails.PurchaseOrderID, PurchaseOrderDetails.ProductID,
    PurchaseOrderDetails.DueDate, PurchaseOrderDetails.OrderQty, PurchaseOrderDetails.UnitPrice, PurchaseOrderDetails.ReceivedQty, PurchaseOrderDetails.RejectedQty,
    [OrderQty]*[UnitPrice] AS LineTotal FROM PurchaseOrderDetails`],
  ['qryEmployeeDirectory', 'Staff with department and manager (self join)', `SELECT Employees.EmployeeID, [Employees].[LastName] & ", " & [Employees].[FirstName] AS FullName, Employees.JobTitle,
    Departments.DepartmentName, Departments.GroupName, Employees.Email, Employees.Phone, Employees.HireDate, [Mgr].[FirstName] & " " & [Mgr].[LastName] AS Manager, Employees.Active
    FROM (Employees INNER JOIN Departments ON Employees.DepartmentID = Departments.DepartmentID) LEFT JOIN Employees AS Mgr ON Employees.ManagerID = Mgr.EmployeeID`],
  ['qryLastPayChange', 'Date of the last pay change of each employee', 'SELECT PayHistory.EmployeeID, Max(PayHistory.RateChangeDate) AS LastChange FROM PayHistory GROUP BY PayHistory.EmployeeID'],
  ['qryCurrentPay', 'Current hourly rate of each employee', `SELECT PayHistory.EmployeeID, PayHistory.Rate, PayHistory.PayFrequency, PayHistory.RateChangeDate
    FROM PayHistory INNER JOIN qryLastPayChange ON (PayHistory.EmployeeID = qryLastPayChange.EmployeeID) AND (PayHistory.RateChangeDate = qryLastPayChange.LastChange)`],
  ['qryHeadcount', 'Active staff and average rate per department', `SELECT Departments.GroupName, Departments.DepartmentName, Count(*) AS Headcount, Avg(qryCurrentPay.Rate) AS AvgRate
    FROM (Employees INNER JOIN Departments ON Employees.DepartmentID = Departments.DepartmentID) INNER JOIN qryCurrentPay ON Employees.EmployeeID = qryCurrentPay.EmployeeID
    WHERE Employees.Active = True GROUP BY Departments.GroupName, Departments.DepartmentName`],
  ['qryReviewSummary', 'Number of reviews and average rating per product', `SELECT Products.ProductName, Count(*) AS Reviews, Avg(ProductReviews.Rating) AS AvgRating
    FROM ProductReviews INNER JOIN Products ON ProductReviews.ProductID = Products.ProductID GROUP BY Products.ProductName`],
  ['qryAllContacts', 'Employees, customers and vendors in one list (union)', `SELECT "Employee" AS ContactType, [FirstName] & " " & [LastName] AS ContactName, Email, Phone FROM Employees WHERE Active = True
    UNION ALL SELECT "Customer", ${customerName}, Email, Phone FROM Customers
    UNION ALL SELECT "Vendor", VendorName, "", "" FROM Vendors ORDER BY ContactName`],
  // One-row totals for the menu: plain queries, so the figures show even before content is enabled
  ['qryKpiSales', 'Sales and gross margin over the last 12 months', `SELECT Sum(qrySalesLines.LineTotal) AS Sales12M, Sum([LineTotal]-[LineCost]) AS Margin12M FROM qrySalesLines WHERE qrySalesLines.OrderDate >= #${DATES.last12}#`],
  ['qryKpiOrders', 'Orders not shipped yet', 'SELECT Count(*) AS OpenOrders FROM SalesOrders WHERE SalesOrders.StatusID In (1,2,3)'],
  ['qryKpiStock', 'Active products below their reorder point', 'SELECT Count(*) AS LowStock FROM qryProductList WHERE qryProductList.Stock < qryProductList.ReorderPoint AND qryProductList.Discontinued = False'],
  ['qryKpiWork', 'Open work orders past their due date', 'SELECT Count(*) AS LateWorkOrders FROM WorkOrders WHERE WorkOrders.EndDate Is Null AND WorkOrders.DueDate < Date()'],
  ['qryDashboard', 'The menu figures in one row', `SELECT qryKpiSales.Sales12M, qryKpiSales.Margin12M, qryKpiOrders.OpenOrders, qryKpiStock.LowStock, qryKpiWork.LateWorkOrders
    FROM qryKpiSales, qryKpiOrders, qryKpiStock, qryKpiWork`],
].map(([name, description, sql]) => ({ op: 'query.create', name, description, sql: sql.replace(/\s*\n\s*/g, ' ') }));

// Crosstab and action queries: the CLI does not create them yet, demo-base.mjs writes them into the file.
export const DIRECT_QUERIES = [
  ['qrySalesCrosstab', 'Sales per category (rows) and year (columns)', `TRANSFORM Sum(qrySalesLines.LineTotal) AS Sales SELECT qrySalesLines.CategoryName, Sum(qrySalesLines.LineTotal) AS Total
    FROM qrySalesLines GROUP BY qrySalesLines.CategoryName PIVOT qrySalesLines.OrderYear`],
  ['qryTerritoryMonthCrosstab', 'Sales per territory (rows) and month (columns) over the last 12 months', `TRANSFORM Sum(qrySalesLines.LineTotal) AS Sales SELECT qrySalesLines.TerritoryName
    FROM qrySalesLines WHERE qrySalesLines.OrderDate >= #${DATES.last12}# GROUP BY qrySalesLines.TerritoryName PIVOT qrySalesLines.OrderMonth`],
  ['qryRaiseAccessoryPrices', 'Action: raises accessory list prices by 5 %', `UPDATE Products SET Products.ListPrice = Round([ListPrice]*1.05,2)
    WHERE Products.SubcategoryID In (SELECT ProductSubcategories.SubcategoryID FROM ProductSubcategories WHERE ProductSubcategories.CategoryID = 4)`],
  ['qryLogAccessoryPrices', 'Action: records today\'s accessory prices in the price history', `INSERT INTO ListPriceHistory (ProductID, StartDate, ListPrice) SELECT Products.ProductID, Date(), Products.ListPrice
    FROM Products WHERE Products.SubcategoryID In (SELECT ProductSubcategories.SubcategoryID FROM ProductSubcategories WHERE ProductSubcategories.CategoryID = 4)`],
  ['qryDeleteOldCancelledOrders', 'Action: deletes cancelled orders more than two years old', `DELETE FROM SalesOrders WHERE SalesOrders.StatusID = 6 AND SalesOrders.OrderDate < #${DATES.oldCutoff}#`],
  ['qryArchiveFirstYear', 'Action: copies the first year of orders into a new table SalesArchive', `SELECT qryOrderList.SalesOrderID, qryOrderList.OrderNumber, qryOrderList.OrderDate, qryOrderList.CustomerName,
    qryOrderList.TotalDue INTO SalesArchive FROM qryOrderList WHERE qryOrderList.OrderDate < #${DATES.firstYearEnd}#`],
].map(([name, description, sql]) => ({ name, description, sql: sql.replace(/\s*\n\s*/g, ' ') }));

// --- Python modules ---
const PY_SALES = `# Order entry: numbering, prices, totals, shipping (Summit Cycles demo)
from datetime import datetime

TAX_RATE = 0.08
FREIGHT_RATE = 0.025


def _today():
    return datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def next_order_number():
    """SO followed by the next free number."""
    last = 0
    for row in db.open_recordset("SELECT Max(SalesOrderID) AS LastID FROM SalesOrders"):
        last = row["LastID"] or 0
    return f"SO{43659 + last}"


def order_before_insert():
    """Before Insert of the order form (the first change to a new order): it gets its number."""
    if not me.txtOrderNumber.value:
        me.txtOrderNumber.value = next_order_number()


def _line_price():
    """List price of the line's product; stores buy at 60 % of list."""
    pid = me.cboProductID.value
    if pid is None:
        return None
    price = 0
    for row in db.open_recordset(f"SELECT ListPrice FROM Products WHERE ProductID = {int(pid)}"):
        price = row["ListPrice"]
    cid = me.parent.cboCustomerID.value
    if cid is not None:
        for row in db.open_recordset(f"SELECT CustomerType FROM Customers WHERE CustomerID = {int(cid)}"):
            if row["CustomerType"] == "Store":
                price = round(price * 0.6, 2)
    return price


def line_product_changed():
    """Another product picked on an order line: its price becomes the unit price."""
    price = _line_price()
    if price is not None:
        me.txtUnitPrice.value = price


def line_before_update():
    """Before an order line is saved: a line without a unit price takes its product's price."""
    if me.txtUnitPrice.value is None:
        price = _line_price()
        if price is not None:
            me.txtUnitPrice.value = price


def lines_changed():
    """After a line is saved or deleted: the order's subtotal, tax and freight are computed again."""
    order = me.parent
    order_id = order.txtSalesOrderID.value
    if order_id is None:
        return
    subtotal = 0
    for row in db.open_recordset(f"SELECT LineTotal FROM SalesOrderDetails WHERE SalesOrderID = {int(order_id)}"):
        subtotal += row["LineTotal"] or 0
    subtotal = round(subtotal, 2)
    order.txtSubTotal.value = subtotal
    order.txtTaxAmt.value = round(subtotal * TAX_RATE, 2)
    order.txtFreight.value = round(subtotal * FREIGHT_RATE, 2)
    order.save_record()


def mark_shipped():
    """Ship today: an order in process, approved or backordered becomes Shipped."""
    status = me.cboStatusID.value
    if status == 5:
        msgbox("This order has already shipped.", title="Summit Cycles")
        return
    if status in (4, 6):
        msgbox("A rejected or cancelled order cannot ship.", title="Summit Cycles")
        return
    if msgbox(f"Ship order {me.txtOrderNumber.value} today?", buttons="yes_no", title="Summit Cycles") != "yes":
        return
    me.cboStatusID.value = 5
    me.txtShipDate.value = _today()
    me.save_record()
`;

const PY_LISTS = `# Filters and shortcuts of the list forms (they also work inside the Workspace navigation form)


def _show(where):
    if where:
        me.apply_filter(where)
    else:
        me.show_all_records()


def filter_orders():
    """Order list: All / Open / Shipped / Cancelled buttons."""
    _show({2: "[StatusID] In (1,2,3)", 3: "[StatusID] = 5", 4: "[StatusID] In (4,6)"}.get(me.grpShow.value, ""))


def open_order():
    """Double-click on an order: opens it in the order form."""
    if me.txtSalesOrderID.value is not None:
        docmd.open_form("frmSalesOrders", where_condition=f"[SalesOrderID] = {int(me.txtSalesOrderID.value)}")


def filter_products():
    """Product list: category box and Low stock button combined."""
    parts = []
    if me.cboCategory.value is not None:
        parts.append(f"[CategoryID] = {int(me.cboCategory.value)}")
    if me.tglLowStock.value:
        parts.append("[Stock] < [ReorderPoint] And [Discontinued] = False")
    _show(" And ".join(parts))


def show_all_products():
    me.cboCategory.value = None
    me.tglLowStock.value = False
    me.show_all_records()


def open_product():
    if me.txtProductID.value is not None:
        docmd.open_form("frmProducts", where_condition=f"[ProductID] = {int(me.txtProductID.value)}")


def filter_work_orders():
    """Work orders: All / Open / Late / Done buttons."""
    _show({2: "[EndDate] Is Null", 3: "[EndDate] Is Null And [DueDate] < Date()", 4: "[EndDate] Is Not Null"}.get(me.grpShow.value, ""))


def complete_work_order():
    """Complete button of a work order row: today becomes its end date."""
    if me.txtEndDate.value is not None:
        msgbox("This work order is already complete.", title="Work orders")
        return
    from datetime import datetime
    me.txtEndDate.value = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    me.save_record()


def search_customers():
    """Customer list: the text typed is looked for in the name, the city and the e-mail."""
    text = (me.txtSearch.value or "").strip().replace('"', '""')
    _show(f'[CustomerName] Like "*{text}*" Or [City] Like "*{text}*" Or [Email] Like "*{text}*"' if text else "")


def open_customer():
    if me.txtCustomerID.value is not None:
        docmd.open_form("frmCustomers", where_condition=f"[CustomerID] = {int(me.txtCustomerID.value)}")


def open_purchase_order():
    if me.txtPurchaseOrderID.value is not None:
        docmd.open_form("frmPurchaseOrders", where_condition=f"[PurchaseOrderID] = {int(me.txtPurchaseOrderID.value)}")


def _date(v):
    """A date typed in a box, as a BaseCraft date literal."""
    if hasattr(v, "strftime"):
        return "#" + v.strftime("%Y-%m-%d") + "#"
    return "#" + str(v) + "#"


def search_orders():
    """Order Search dialog: builds a filter from the boxes filled in and opens the order list with it."""
    parts = []
    text = (me.txtCustomer.value or "").strip().replace('"', '""')
    if text:
        parts.append(f'[CustomerName] Like "*{text}*"')
    if me.txtFrom.value:
        parts.append(f"[OrderDate] >= {_date(me.txtFrom.value)}")
    if me.txtTo.value:
        parts.append(f"[OrderDate] <= {_date(me.txtTo.value)}")
    if me.cboStatus.value is not None:
        parts.append(f"[StatusID] = {int(me.cboStatus.value)}")
    if me.txtMinTotal.value:
        parts.append(f"[TotalDue] >= {float(me.txtMinTotal.value)}")
    docmd.close(object_type="form", object_name="frmOrderSearch")
    if parts:
        docmd.open_form("frmOrderList", where_condition=" And ".join(parts))
    else:
        docmd.open_form("frmOrderList")
`;

const PY_PURCHASING = `# Purchasing: reorder a product, receive a purchase order
from datetime import datetime, timedelta


def _today():
    return datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def reorder_now():
    """Products form: a pending purchase order for this product, with its cheapest supplier."""
    pid = me.txtProductID.value
    best = None
    for row in db.open_recordset(f"SELECT VendorID, StandardPrice, MinOrderQty, AverageLeadTime FROM ProductVendors WHERE ProductID = {int(pid)} ORDER BY StandardPrice"):
        best = row.to_dict()
        break
    if best is None:
        msgbox("No vendor sells this product: it is made in our plant. Plan a work order instead.", title="Reorder")
        return
    qty = max(best["MinOrderQty"] or 1, me.txtReorderPoint.value or 1)
    db.open_recordset("PurchaseOrders").add({"VendorID": best["VendorID"], "OrderDate": _today(), "Status": "Pending", "ShipMethodID": 5, "Freight": 0})
    po_id = None
    for row in db.open_recordset("SELECT Max(PurchaseOrderID) AS LastID FROM PurchaseOrders"):
        po_id = row["LastID"]
    db.open_recordset("PurchaseOrderDetails").add({"PurchaseOrderID": po_id, "ProductID": pid, "OrderQty": qty, "UnitPrice": best["StandardPrice"],
                                                   "DueDate": _today() + timedelta(days=best["AverageLeadTime"] or 14), "ReceivedQty": 0, "RejectedQty": 0})
    if msgbox(f"Purchase order {po_id} created: {qty} units at {best['StandardPrice']:.2f}. Open it?", buttons="yes_no", title="Reorder") == "yes":
        docmd.open_form("frmPurchaseOrders", where_condition=f"[PurchaseOrderID] = {po_id}")


def receive_po():
    """Purchase orders form: every line received in full, the order complete."""
    if me.cboStatus.value == "Complete":
        msgbox("This purchase order is already complete.", title="Receive")
        return
    if me.cboStatus.value == "Rejected":
        msgbox("A rejected purchase order cannot be received.", title="Receive")
        return
    count = db.execute(f"UPDATE PurchaseOrderDetails SET ReceivedQty = OrderQty WHERE PurchaseOrderID = {int(me.txtPurchaseOrderID.value)}")
    me.cboStatus.value = "Complete"
    me.txtShipDate.value = _today()
    me.save_record()
    me.sfrLines.form.requery()
    msgbox(f"{count} line(s) received.", title="Receive")
`;

const PY_PEOPLE = `# Human resources: pay raises
from datetime import datetime


def give_raise():
    """Employees form, Pay page: a new pay rate from today, a percentage above the current one."""
    eid = me.txtEmployeeID.value
    answer = inputbox("Raise in percent:", "Give a raise", "4")
    if answer is None or str(answer).strip() == "":
        return
    try:
        percent = float(str(answer).replace(",", "."))
    except ValueError:
        msgbox("Type a number, for example 4.5.", title="Give a raise")
        return
    rate, frequency = None, "Monthly"
    for row in db.open_recordset(f"SELECT Rate, PayFrequency FROM qryCurrentPay WHERE EmployeeID = {int(eid)}"):
        rate, frequency = row["Rate"], row["PayFrequency"]
    if rate is None:
        msgbox("This employee has no pay rate yet.", title="Give a raise")
        return
    new_rate = round(rate * (1 + percent / 100), 2)
    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    db.open_recordset("PayHistory").add({"EmployeeID": eid, "RateChangeDate": today, "Rate": new_rate, "PayFrequency": frequency})
    me.sfrPay.form.requery()
    msgbox(f"New rate: {new_rate:.2f} an hour (was {rate:.2f}).", title="Give a raise")
`;

export const MODULES = [
  { op: 'module.create', name: 'SalesTools', description: 'Order entry: numbering, prices, totals, shipping', code: PY_SALES },
  { op: 'module.create', name: 'ListTools', description: 'Filters and shortcuts of the list forms and the order search', code: PY_LISTS },
  { op: 'module.create', name: 'PurchasingTools', description: 'Reorder a product, receive a purchase order', code: PY_PURCHASING },
  { op: 'module.create', name: 'PeopleTools', description: 'Pay raises', code: PY_PEOPLE },
];

// --- Macros ---
const openForm = (FormName, more = {}) => act('OpenForm', { FormName, ...more });
const preview = (ReportName, WhereCondition) => act('OpenReport', { ReportName, View: 'preview', ...(WhereCondition ? { WhereCondition } : {}) });
const NAV = [['Orders', 'frmSalesOrders'], ['OrderList', 'frmOrderList'], ['OrderSearch', 'frmOrderSearch', { WindowMode: 'dialog' }], ['Customers', 'frmCustomers'],
  ['CustomerList', 'frmCustomerList'], ['SalesTeam', 'frmSalesTeam'], ['Territories', 'frmTerritories'], ['Products', 'frmProducts'], ['ProductList', 'frmProductList'],
  ['WorkOrders', 'frmWorkOrders'], ['Vendors', 'frmVendors'], ['PurchaseOrders', 'frmPurchaseOrders'], ['Employees', 'frmEmployees'], ['Departments', 'frmDepartments'],
  ['Dashboard', 'frmDashboard'], ['Workspace', 'frmWorkspace'], ['ReportCenter', 'frmReportCenter', { WindowMode: 'dialog' }], ['About', 'frmAbout', { WindowMode: 'dialog' }]];
const yearWhere = (f) => `[TempVars]![ReportYear] Is Null Or [${f}]=[TempVars]![ReportYear]`;
const REPORT_CHOICES = [['Sales by month', 'rptSalesByMonth', yearWhere('OrderYear')], ['Sales by territory', 'rptSalesByTerritory', yearWhere('OrderYear')],
  ['Top products', 'rptTopProducts'], ['Sales team scorecard', 'rptSalesTeamScorecard'], ['Orders between two dates', 'rptOrdersByDate'], ['Product catalog', 'rptProductCatalog'],
  ['Inventory valuation', 'rptInventoryValuation'], ['Reorder list', 'rptReorderList'], ['Scrap by reason', 'rptWorkOrderScrap'], ['Vendor directory', 'rptVendorDirectory'],
  ['Employee directory', 'rptEmployeeDirectory'], ['Store mailing labels', 'rptCustomerLabels']];
export const MACROS = [
  { op: 'macro.create', name: 'mcrNavigation', description: 'Opens the forms of the main menu (one submacro each)', items: NAV.map(([n, f, more]) => sub(n, [openForm(f, more)])) },
  { op: 'macro.create', name: 'mcrOrders', description: 'Buttons of the order form', items: [
    sub('NewOrder', [act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'cboCustomerID' })]),
    sub('PrintInvoice', [act('SaveRecord'), preview('rptInvoice')]),
    sub('CancelOrder', [
      { k: 'comment', text: 'A shipped order stays as it is; any other one becomes Cancelled (status 6).' },
      iff('[Forms]![frmSalesOrders]![StatusID]=5', [act('MessageBox', { Message: 'A shipped order cannot be cancelled.', Type: 'warning', Title: 'Summit Cycles' })],
        [act('SetValue', { Item: '[Forms]![frmSalesOrders]![StatusID]', Expression: '6' }), act('SaveRecord'),
          act('MessageBox', { Message: 'The order is cancelled.', Type: 'information', Title: 'Summit Cycles' })]),
    ]),
  ] },
  { op: 'macro.create', name: 'mcrReports', description: 'Report Center: previews the report picked', items: [
    sub('Preview', [
      { k: 'comment', text: 'The choices go to TempVars and the dialog closes first: a modal dialog left open would keep the preview behind it.' },
      act('SetTempVar', { Name: 'ReportChoice', Expression: '[Forms]![frmReportCenter]![grpReport]' }),
      act('SetTempVar', { Name: 'ReportYear', Expression: '[Forms]![frmReportCenter]![cboYear]' }),
      act('CloseWindow', { ObjectType: 'form', ObjectName: 'frmReportCenter' }),
      { k: 'if', branches: REPORT_CHOICES.map(([, r, where], i) => ({ cond: `[TempVars]![ReportChoice]=${i + 1}`, items: [preview(r, where)] })),
        else: [act('MessageBox', { Message: 'Pick a report first.', Type: 'information', Title: 'Report Center' })] }]),
  ] },
  { op: 'macro.create', name: 'mcrCustomers', description: 'Customer form: store fields only for stores', items: [
    sub('StoreFields', [iff('[Forms]![frmCustomers]![CustomerType]="Store"',
      [act('SetProperty', { ControlName: 'txtStoreName', Property: 'enabled', Value: 'True' }), act('SetProperty', { ControlName: 'cboSalesPersonID', Property: 'enabled', Value: 'True' })],
      [act('SetProperty', { ControlName: 'txtStoreName', Property: 'enabled', Value: 'False' }), act('SetProperty', { ControlName: 'cboSalesPersonID', Property: 'enabled', Value: 'False' })])]),
  ] },
];

// --- Forms ---
const SELLERS = 'SELECT SalesPeople.EmployeeID, [FirstName] & " " & [LastName] AS SalesPerson FROM SalesPeople INNER JOIN Employees ON SalesPeople.EmployeeID = Employees.EmployeeID ORDER BY [LastName]';
const close = (left, top = 0.15) => button('btnClose', left, top, 2.8, 'Close', run(act('CloseWindow')), C.slate);
const listForm = { DefaultView: 'continuous', AllowAdditions: false, AllowEdits: false, AllowDeletions: false };
const dblOpen = (fn) => ({ OnDblClick: `=${fn}()`, ControlTipText: 'Double-click to open', FontWeight: 'bold', ForeColor: C.steel });
const statusRules = fc({ op: 'equal', a: '5', fore: C.green, bold: true }, { op: 'equal', a: '3', fore: C.amber, bold: true }, { op: 'expression', a: '[StatusID] In (4,6)', fore: C.red, bold: true });
const statusNameRules = fc({ op: 'equal', a: '"Shipped"', fore: C.green }, { op: 'equal', a: '"Backordered"', fore: C.amber, bold: true },
  { op: 'expression', a: '[StatusID] In (4,6)', fore: C.red, bold: true }, { op: 'expression', a: '[StatusID] In (1,2)', fore: C.steel, bold: true });

export function forms() {
  const F = [];
  // Subforms first: a form's subform must exist when the form is created
  F.push(form('sfrOrderLines', 'Lines of a sales order (subform)', formDoc(query('qryOrderLinesEdit'), 13.4, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Product', 0.2, 5.6], ['Qty', 6, 1.3, 1], ['Unit price', 7.5, 2, 1], ['Disc.', 9.7, 1.3, 1], ['Total', 11.2, 2, 1]], C.navy) },
    detail(0.75, [
      ctl('comboBox', 'cboProductID', 0.2, 0.05, 5.6, 0.65, { ControlSource: 'ProductID', RowSourceType: 'tableQuery', RowSource: 'SELECT ProductID, ProductName, ListPrice FROM Products ORDER BY ProductName',
        ColumnCount: 3, ColumnWidths: '0;3969;1134', BoundColumn: 1, LimitToList: true, ...box, AfterUpdate: '=line_product_changed()' }),
      ctl('textBox', 'txtOrderQty', 6, 0.05, 1.3, 0.65, { ControlSource: 'OrderQty', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtUnitPrice', 7.5, 0.05, 2, 0.65, { ControlSource: 'UnitPrice', ...money, ...box }),
      ctl('textBox', 'txtUnitPriceDiscount', 9.7, 0.05, 1.3, 0.65, { ControlSource: 'UnitPriceDiscount', Format: 'percent', DecimalPlaces: '0', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtLineTotal', 11.2, 0.05, 2, 0.65, { ControlSource: 'LineTotal', ...money, ...box, ...ro, FontWeight: 'bold' }),
    ], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false, BeforeUpdate: '=line_before_update()', AfterUpdate: '=lines_changed()', AfterDelConfirm: '=lines_changed()' })));

  F.push(form('sfrCustomerOrders', 'Orders of a customer (subform)', formDoc(query('qryOrderList'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Order', 0.2, 2.6], ['Date', 3, 2.6], ['Status', 5.8, 3], ['Territory', 9, 3.4], ['Total due', 14.4, 3.2, 1]], C.navy) },
    detail(0.75, [hidden('txtSalesOrderID', 'SalesOrderID'), cell('txtOrderNumber', 'OrderNumber', 0.2, 2.6, dblOpen('open_order')), cell('txtOrderDate', 'OrderDate', 3, 2.6, { Format: 'mediumDate' }),
      cell('txtStatusName', 'StatusName', 5.8, 3, { FormatConditions: statusNameRules }), cell('txtTerritoryName', 'TerritoryName', 9, 3.4), cell('txtTotalDue', 'TotalDue', 14.4, 3.2, money)], C.white, { AlternateBackColor: C.snow }),
  ], { ...listForm, NavigationButtons: false, OrderBy: 'OrderDate DESC' })));

  F.push(form('sfrProductInventory', 'Stock of a product per location (subform)', formDoc(table('ProductInventory'), 12, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Location', 0.2, 5], ['Shelf', 5.4, 1.6], ['Bin', 7.2, 1.4, 1], ['Quantity', 8.8, 2.6, 1]], C.navy) },
    detail(0.75, [ctl('comboBox', 'cboLocationID', 0.2, 0.05, 5, 0.65, { ControlSource: 'LocationID', RowSourceType: 'tableQuery', RowSource: 'SELECT LocationID, LocationName FROM Locations ORDER BY LocationName',
      ColumnCount: 2, ColumnWidths: '0;2835', BoundColumn: 1, LimitToList: true, ...box }),
    ctl('textBox', 'txtShelf', 5.4, 0.05, 1.6, 0.65, { ControlSource: 'Shelf', ...box }), ctl('textBox', 'txtBin', 7.2, 0.05, 1.4, 0.65, { ControlSource: 'Bin', TextAlign: 'right', ...box }),
    ctl('textBox', 'txtQuantity', 8.8, 0.05, 2.6, 0.65, { ControlSource: 'Quantity', TextAlign: 'right', ...box, FontWeight: 'bold' })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false })));

  F.push(form('sfrStockTotal', 'Total stock of a product (subform)', formDoc(query('qryStockOnHand'), 6, [
    detail(2, [label('lblOnHand', 0.3, 0.2, 5.4, 'TOTAL ON HAND', { FontWeight: 'bold', ForeColor: C.steel }),
      ctl('textBox', 'txtOnHand', 0.3, 0.8, 5.4, 1, { ControlSource: 'OnHand', FontName: FONT, FontSize: 22, FontWeight: 'bold', ForeColor: C.navy, BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true })], C.white),
  ], { NavigationButtons: false, AllowAdditions: false, AllowEdits: false })));

  F.push(form('sfrProductVendors', 'Vendors of a product (subform)', formDoc(table('ProductVendors'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Vendor', 0.2, 6], ['Price', 6.4, 2.4, 1], ['Last cost', 9, 2.4, 1], ['Lead (days)', 11.6, 2, 1], ['Min', 13.8, 1.8, 1], ['Max', 15.8, 1.8, 1]], C.navy) },
    detail(0.75, [ctl('comboBox', 'cboVendorID', 0.2, 0.05, 6, 0.65, { ControlSource: 'VendorID', RowSourceType: 'tableQuery', RowSource: 'SELECT VendorID, VendorName FROM Vendors ORDER BY VendorName', ColumnCount: 2, ColumnWidths: '0;3402', BoundColumn: 1, LimitToList: true, ...box }),
      ctl('textBox', 'txtStandardPrice', 6.4, 0.05, 2.4, 0.65, { ControlSource: 'StandardPrice', ...money, ...box }), ctl('textBox', 'txtLastReceiptCost', 9, 0.05, 2.4, 0.65, { ControlSource: 'LastReceiptCost', ...money, ...box }),
      ctl('textBox', 'txtAverageLeadTime', 11.6, 0.05, 2, 0.65, { ControlSource: 'AverageLeadTime', TextAlign: 'right', ...box }), ctl('textBox', 'txtMinOrderQty', 13.8, 0.05, 1.8, 0.65, { ControlSource: 'MinOrderQty', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtMaxOrderQty', 15.8, 0.05, 1.8, 0.65, { ControlSource: 'MaxOrderQty', TextAlign: 'right', ...box })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false })));

  F.push(form('sfrBillOfMaterials', 'Components of an assembly (subform)', formDoc(query('qryBillOfMaterials'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Number', 0.2, 2.8], ['Component', 3.2, 6.6], ['Qty', 10, 1.4, 1], ['Level', 11.6, 1.4, 1], ['Unit cost', 13.2, 2.1, 1], ['Cost', 15.5, 2.1, 1]], C.navy) },
    detail(0.75, [cell('txtProductNumber', 'ProductNumber', 0.2, 2.8, { ForeColor: C.muted }), cell('txtProductName', 'ProductName', 3.2, 6.6), cell('txtPerAssemblyQty', 'PerAssemblyQty', 10, 1.4, { TextAlign: 'right' }),
      cell('txtBOMLevel', 'BOMLevel', 11.6, 1.4, { TextAlign: 'right' }), cell('txtStandardCost', 'StandardCost', 13.2, 2.1, money), cell('txtExtendedCost', 'ExtendedCost', 15.5, 2.1, { ...money, FontWeight: 'bold' })], C.white, { AlternateBackColor: C.snow }),
  ], { ...listForm, NavigationButtons: false })));

  F.push(form('sfrPriceHistory', 'List price history of a product (subform)', formDoc(table('ListPriceHistory'), 8.4, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['From', 0.2, 2.6], ['To', 3, 2.6], ['Price', 5.8, 2.2, 1]], C.navy) },
    detail(0.75, [ctl('textBox', 'txtStartDate', 0.2, 0.05, 2.6, 0.65, { ControlSource: 'StartDate', Format: 'shortDate', ...box }), ctl('textBox', 'txtEndDate', 3, 0.05, 2.6, 0.65, { ControlSource: 'EndDate', Format: 'shortDate', ...box }),
      ctl('textBox', 'txtListPrice', 5.8, 0.05, 2.2, 0.65, { ControlSource: 'ListPrice', ...money, ...box })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false, OrderBy: 'StartDate DESC' })));

  F.push(form('sfrProductReviews', 'Reviews of a product (subform)', formDoc(table('ProductReviews'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Date', 0.2, 2.4], ['Reviewer', 2.8, 3.2], ['Stars', 6.2, 1.3, 1], ['Comment', 7.8, 9.8]], C.navy) },
    detail(1.1, [ctl('textBox', 'txtReviewDate', 0.2, 0.05, 2.4, 0.65, { ControlSource: 'ReviewDate', Format: 'shortDate', ...box }), ctl('textBox', 'txtReviewerName', 2.8, 0.05, 3.2, 0.65, { ControlSource: 'ReviewerName', ...box }),
      ctl('textBox', 'txtRating', 6.2, 0.05, 1.3, 0.65, { ControlSource: 'Rating', TextAlign: 'right', ...box, FontWeight: 'bold',
        FormatConditions: fc({ op: 'greaterEqual', a: '4', fore: C.green, back: C.paleGreen }, { op: 'lessEqual', a: '2', fore: C.red, back: C.paleRed }) }),
      ctl('textBox', 'txtComments', 7.8, 0.05, 9.8, 1, { ControlSource: 'Comments', ...box, FontSize: 9 })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false, OrderBy: 'ReviewDate DESC' })));

  F.push(form('sfrVendorProducts', 'Products a vendor sells us (subform)', formDoc(table('ProductVendors'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Product', 0.2, 7.6], ['Price', 8, 2.4, 1], ['Lead (days)', 10.6, 2.2, 1], ['Min', 13, 2, 1], ['Max', 15.2, 2, 1]], C.navy) },
    detail(0.75, [ctl('comboBox', 'cboProductID', 0.2, 0.05, 7.6, 0.65, { ControlSource: 'ProductID', RowSourceType: 'tableQuery', RowSource: 'SELECT ProductID, ProductName FROM Products WHERE MakeFlag = False ORDER BY ProductName', ColumnCount: 2, ColumnWidths: '0;4300', BoundColumn: 1, LimitToList: true, ...box }),
      ctl('textBox', 'txtStandardPrice', 8, 0.05, 2.4, 0.65, { ControlSource: 'StandardPrice', ...money, ...box }), ctl('textBox', 'txtAverageLeadTime', 10.6, 0.05, 2.2, 0.65, { ControlSource: 'AverageLeadTime', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtMinOrderQty', 13, 0.05, 2, 0.65, { ControlSource: 'MinOrderQty', TextAlign: 'right', ...box }), ctl('textBox', 'txtMaxOrderQty', 15.2, 0.05, 2, 0.65, { ControlSource: 'MaxOrderQty', TextAlign: 'right', ...box })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false })));

  F.push(form('sfrVendorOrders', 'Purchase orders of a vendor (subform)', formDoc(table('PurchaseOrders'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['PO #', 0.2, 2], ['Ordered', 2.4, 3], ['Received', 5.6, 3], ['Status', 8.8, 3], ['Freight', 12, 2.6, 1]], C.navy) },
    detail(0.75, [cell('txtPurchaseOrderID', 'PurchaseOrderID', 0.2, 2, dblOpen('open_purchase_order')), cell('txtOrderDate', 'OrderDate', 2.4, 3, { Format: 'mediumDate' }), cell('txtShipDate', 'ShipDate', 5.6, 3, { Format: 'mediumDate' }),
      cell('txtStatus', 'Status', 8.8, 3, { FormatConditions: fc({ op: 'equal', a: '"Pending"', fore: C.amber, bold: true }, { op: 'equal', a: '"Rejected"', fore: C.red, bold: true }) }),
      cell('txtFreight', 'Freight', 12, 2.6, money)], C.white, { AlternateBackColor: C.snow }),
  ], { ...listForm, NavigationButtons: false, OrderBy: 'OrderDate DESC' })));

  F.push(form('sfrVendorStats', 'Totals of a vendor (subform)', formDoc(query('qryVendorPerformance'), 18, [
    detail(3, [
      field('Lines', 0.3, 0.3, 3, { props: { ...ro, TextAlign: 'right' } }, 'PO lines'), field('Purchased', 3.6, 0.3, 4, { props: { ...ro, ...money0 } }),
      field('Received', 7.9, 0.3, 3, { props: { ...ro, TextAlign: 'right' } }, 'Units received'), field('Rejected', 11.2, 0.3, 3, { props: { ...ro, TextAlign: 'right' } }, 'Units rejected'),
      field('RejectRate', 14.5, 0.3, 3, { props: { ...ro, ...pct, FormatConditions: fc({ op: 'greater', a: '0.02', fore: C.red, bold: true }, { op: 'lessEqual', a: '0.02', fore: C.green, bold: true }) } }, 'Reject rate'),
    ], C.white),
  ], { NavigationButtons: false, AllowAdditions: false, AllowEdits: false })));

  F.push(form('sfrPOLines', 'Lines of a purchase order (subform)', formDoc(query('qryPOLinesEdit'), 18.6, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Product', 0.2, 6], ['Due', 6.4, 2.4], ['Qty', 9, 1.6, 1], ['Unit price', 10.8, 2.1, 1], ['Received', 13.1, 1.6, 1], ['Rejected', 14.9, 1.4, 1], ['Total', 16.4, 2, 1]], C.navy) },
    detail(0.75, [ctl('comboBox', 'cboProductID', 0.2, 0.05, 6, 0.65, { ControlSource: 'ProductID', RowSourceType: 'tableQuery', RowSource: 'SELECT ProductID, ProductName FROM Products ORDER BY ProductName', ColumnCount: 2, ColumnWidths: '0;3402', BoundColumn: 1, LimitToList: true, ...box }),
      ctl('textBox', 'txtDueDate', 6.4, 0.05, 2.4, 0.65, { ControlSource: 'DueDate', Format: 'shortDate', ...box }), ctl('textBox', 'txtOrderQty', 9, 0.05, 1.6, 0.65, { ControlSource: 'OrderQty', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtUnitPrice', 10.8, 0.05, 2.1, 0.65, { ControlSource: 'UnitPrice', ...money, ...box }), ctl('textBox', 'txtReceivedQty', 13.1, 0.05, 1.6, 0.65, { ControlSource: 'ReceivedQty', TextAlign: 'right', ...box }),
      ctl('textBox', 'txtRejectedQty', 14.9, 0.05, 1.4, 0.65, { ControlSource: 'RejectedQty', TextAlign: 'right', ...box, FormatConditions: fc({ op: 'greater', a: '0', fore: C.red, bold: true }) }),
      ctl('textBox', 'txtLineTotal', 16.4, 0.05, 2, 0.65, { ControlSource: 'LineTotal', ...money, ...box, ...ro, FontWeight: 'bold' })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false })));

  F.push(form('sfrPayHistory', 'Pay history of an employee (subform)', formDoc(table('PayHistory'), 11, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['From', 0.2, 3], ['Hourly rate', 3.4, 3, 1], ['Paid', 6.8, 3.6]], C.navy) },
    detail(0.75, [ctl('textBox', 'txtRateChangeDate', 0.2, 0.05, 3, 0.65, { ControlSource: 'RateChangeDate', Format: 'shortDate', ...box }),
      ctl('textBox', 'txtRate', 3.4, 0.05, 3, 0.65, { ControlSource: 'Rate', ...money, ...box, FontWeight: 'bold' }),
      ctl('comboBox', 'cboPayFrequency', 6.8, 0.05, 3.6, 0.65, { ControlSource: 'PayFrequency', RowSourceType: 'valueList', RowSource: 'Monthly;Biweekly', ColumnCount: 1, LimitToList: true, ...box })], C.white),
  ], { DefaultView: 'continuous', NavigationButtons: false, OrderBy: 'RateChangeDate DESC' })));

  F.push(form('sfrStaffList', 'Employees of a department or of a manager (subform)', formDoc(table('Employees'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Last name', 0.2, 3.6], ['First name', 4, 3.2], ['Job title', 7.4, 7], ['Hired', 14.6, 2.6]], C.navy) },
    detail(0.75, [cell('txtLastName', 'LastName', 0.2, 3.6, { FontWeight: 'bold' }), cell('txtFirstName', 'FirstName', 4, 3.2), cell('txtJobTitle', 'JobTitle', 7.4, 7, { ForeColor: C.muted }),
      cell('txtHireDate', 'HireDate', 14.6, 2.6, { Format: 'mediumDate' })], C.white, { AlternateBackColor: C.snow }),
  ], { ...listForm, NavigationButtons: false, OrderBy: 'LastName, FirstName' })));

  F.push(form('sfrTerritoryTeam', 'Sales representatives of a territory (subform)', formDoc(query('qrySalesPersonPerformance'), 18, [
    { kind: 'formHeader', height: cm(0.75), props: { Visible: true, BackColor: C.ice }, controls: heads(0.1, [['Sales representative', 0.2, 5.4], ['Yearly quota', 5.8, 3.4, 1], ['Sales, 12 months', 9.4, 3.4, 1], ['Of quota', 13, 2.4, 1]], C.navy) },
    detail(0.75, [cell('txtSalesPerson', 'SalesPerson', 0.2, 5.4, { FontWeight: 'bold' }), cell('txtSalesQuota', 'SalesQuota', 5.8, 3.4, money0), cell('txtSales12M', 'Sales12M', 9.4, 3.4, money0),
      cell('txtQuotaPct', 'QuotaPct', 13, 2.4, { ...pct, FormatConditions: fc({ op: 'greaterEqual', a: '1', fore: C.green, bold: true }, { op: 'less', a: '0.8', fore: C.red, bold: true }) })], C.white),
  ], { ...listForm, NavigationButtons: false })));

  // --- Sales ---
  const W = 20;
  F.push(form('frmSalesOrders', 'Sales order with its lines, totals and shipping', formDoc(table('SalesOrders'), W, [
    header(2.3, [...title('Sales Order', W, 'Enter and follow an order'),
      ctl('textBox', 'txtHeaderNumber', W - 6.6, 0.45, 6, 1, { ControlSource: 'OrderNumber', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.orange, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(13, [
      field('SalesOrderID', 0.6, 0.3, 2, { props: { ...ro, TabStop: false } }, 'ID'),
      field('OrderNumber', 2.9, 0.3, 3, { props: ro }, 'Order number'),
      combo('CustomerID', 6.2, 0.3, 8, 'qryCustomerPick', '0;4536;2268', 'Customer', { ColumnHeads: false }),
      combo('StatusID', 14.5, 0.3, 4.9, 'SELECT StatusID, StatusName FROM OrderStatuses ORDER BY StatusID', '0;2268', 'Status', { FontWeight: 'bold', FormatConditions: statusRules }),
      field('OrderDate', 0.6, 1.8, 3.2, { props: { Format: 'shortDate', DefaultValue: 'Date()' } }, 'Ordered'),
      field('DueDate', 4.1, 1.8, 3.2, { props: { Format: 'shortDate', DefaultValue: 'Date()+12' } }, 'Due'),
      field('ShipDate', 7.6, 1.8, 3.2, { props: { Format: 'shortDate',
        FormatConditions: fc({ op: 'expression', a: '[ShipDate]>[DueDate]', fore: C.red, bold: true }) } }, 'Shipped'),
      check('OnlineOrder', 11.3, 2.45, 'Online order'),
      field('PurchaseOrderNumber', 14.5, 1.8, 4.9, {}, 'Customer PO'),
      combo('SalesPersonID', 0.6, 3.3, 6.4, SELLERS, '0;3402', 'Sales representative'),
      combo('TerritoryID', 7.3, 3.3, 4.6, 'SELECT TerritoryID, TerritoryName FROM Territories ORDER BY TerritoryName', '0;2268', 'Territory'),
      combo('ShipMethodID', 12.2, 3.3, 7.2, 'SELECT ShipMethodID, ShipMethodName FROM ShipMethods ORDER BY ShipMethodName', '0;3402', 'Ship via'),
      tabs('tabOrder', 0.6, 4.9, 13.8, 7.8, ['Lines', 'Shipping', 'Notes'], [
        onPage(0, subform('sfrLines', 0.8, 5.9, 13.4, 6.6, 'sfrOrderLines', 'SalesOrderID', 'SalesOrderID')),
        onPage(1, field('=IIf(IsNull([ShipDate]),Null,DateDiff("d",[OrderDate],[ShipDate]))', 1, 6.1, 4, { name: 'txtDaysToShip', props: { ...ro, TextAlign: 'right' } }, 'Days to ship')),
        onPage(1, field('=IIf(IsNull([ShipDate]),IIf([DueDate]<Date(),"Overdue","Not shipped yet"),IIf([ShipDate]>[DueDate],"Shipped late","Shipped on time"))', 5.4, 6.1, 5, { name: 'txtShipping', props: { ...ro, FontWeight: 'bold',
          FormatConditions: fc({ op: 'equal', a: '"Shipped on time"', fore: C.green }, { op: 'expression', a: '[ShipDate]>[DueDate] Or ([ShipDate] Is Null And [DueDate]<Date())', fore: C.red }) } }, 'Delivery')),
        onPage(2, field('Comment', 1, 6.1, 12.8, { height: 5.6, props: { EnterKeyBehavior: 'newLine' } }, 'Comment')),
      ]),
      ctl('rectangle', 'boxTotals', 14.7, 4.9, 4.7, 7.8, { BackColor: C.white, BackStyle: 'normal', BorderStyle: 'solid', BorderColor: C.line }),
      label('lblTotals', 15, 5.1, 4.2, 'TOTALS', { FontWeight: 'bold', ForeColor: C.steel }),
      field('SubTotal', 15, 5.8, 4.1, { props: { ...ro, ...money } }, 'Subtotal'),
      field('TaxAmt', 15, 7.2, 4.1, { props: { ...ro, ...money } }, 'Tax (8 %)'),
      field('Freight', 15, 8.6, 4.1, { props: { ...ro, ...money } }, 'Freight'),
      field('=[SubTotal]+[TaxAmt]+[Freight]', 15, 10.2, 4.1, { name: 'txtTotalDue', height: 0.9, props: { ...ro, ...money, FontSize: 14, FontWeight: 'bold', ForeColor: C.navy } }, 'Total due'),
    ]),
    footer(1.2, [
      button('btnNew', 0.6, 0.15, 3, 'New order', 'mcrOrders.NewOrder'),
      button('btnShip', 3.8, 0.15, 3, 'Ship today', '=mark_shipped()', C.green),
      button('btnCancel', 7, 0.15, 3.2, 'Cancel order', 'mcrOrders.CancelOrder', C.red),
      button('btnInvoice', 10.4, 0.15, 3.2, 'Print invoice', 'mcrOrders.PrintInvoice', C.steel),
      close(W - 3.4),
    ]),
  ], { Caption: 'Sales Order', OrderBy: 'SalesOrderID DESC', BeforeInsert: '=order_before_insert()' })));

  const LW = 24;
  F.push(form('frmOrderList', 'All orders, filtered by status; double-click opens one', formDoc(query('qryOrderList'), LW, [
    header(3.3, [...title('Orders', LW, 'Double-click an order number to open it'),
      ctl('optionGroup', 'grpShow', 12.6, 0.5, 10.8, 1.1, { DefaultValue: '1', BorderStyle: 'transparent', BackStyle: 'transparent', AfterUpdate: '=filter_orders()' },
        ['All', 'Open', 'Shipped', 'Cancelled'].map((c, i) => ctl('toggleButton', `tgl${c}`, 12.7 + i * 2.65, 0.6, 2.55, 0.85, { Caption: c, OptionValue: i + 1, FontName: FONT, FontSize: 10, FontWeight: 'bold' }))),
      ...heads(2.6, [['Order', 0.4, 2.6], ['Date', 3.2, 2.6], ['Customer', 6, 6.4], ['Territory', 12.6, 3.2], ['Status', 16, 2.8], ['Total due', 19, 3, 1], ['Web', 22.4, 1]])]),
    detail(0.75, [hidden('txtSalesOrderID', 'SalesOrderID'), cell('txtOrderNumber', 'OrderNumber', 0.4, 2.6, dblOpen('open_order')), cell('txtOrderDate', 'OrderDate', 3.2, 2.6, { Format: 'mediumDate' }),
      cell('txtCustomerName', 'CustomerName', 6, 6.4), cell('txtTerritoryName', 'TerritoryName', 12.6, 3.2, { ForeColor: C.muted }),
      cell('txtStatusName', 'StatusName', 16, 2.8, { FormatConditions: statusNameRules }), cell('txtTotalDue', 'TotalDue', 19, 3, money),
      ctl('checkBox', 'chkOnlineOrder', 22.6, 0.15, 0.45, 0.45, { ControlSource: 'OnlineOrder' })], C.white, { AlternateBackColor: C.snow }),
    footer(1.2, [label('lblHint', 0.6, 0.35, 14, 'Filter with the buttons above, or right-click a column for more filters.'), close(LW - 3.4)]),
  ], { ...listForm, OrderBy: 'OrderDate DESC', Caption: 'Orders' })));

  F.push(form('frmOrderSearch', 'Dialog: search orders by customer, dates, status and amount', formDoc(null, 12, [
    header(1.6, [ctl('label', 'lblTitle', 0.6, 0.3, 10.8, 1, { Caption: 'Find orders', FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.white })]),
    detail(6.6, [
      field('', 0.6, 0.3, 10.8, { name: 'txtCustomer' }, 'Customer name contains'),
      field('', 0.6, 1.8, 5.2, { name: 'txtFrom', props: { Format: 'shortDate', ShowDatePicker: 'forDates' } }, 'Ordered from'),
      field('', 6.2, 1.8, 5.2, { name: 'txtTo', props: { Format: 'shortDate', ShowDatePicker: 'forDates' } }, 'to'),
      field('', 0.6, 3.3, 5.2, { name: 'cboStatus', kind: 'comboBox', props: { RowSourceType: 'tableQuery', RowSource: 'SELECT StatusID, StatusName FROM OrderStatuses ORDER BY StatusID', ColumnCount: 2, ColumnWidths: '0;2268', BoundColumn: 1, LimitToList: true } }, 'Status'),
      field('', 6.2, 3.3, 5.2, { name: 'txtMinTotal', props: { TextAlign: 'right' } }, 'Total due at least'),
      button('btnSearch', 0.6, 5.2, 5.2, 'Search', '=search_orders()', C.orange, { Default: true }),
      button('btnCancel', 6.2, 5.2, 5.2, 'Cancel', run(act('CloseWindow')), C.slate, { Cancel: true }),
    ]),
  ], { PopUp: true, Modal: true, BorderStyle: 'dialog', AutoCenter: true, NavigationButtons: false, Caption: 'Find orders' })));

  F.push(form('frmCustomers', 'Customer card: details, orders, sales history', formDoc(table('Customers'), W, [
    header(2.3, [...title('Customer', W),
      ctl('textBox', 'txtHeaderName', 4.4, 0.45, W - 5, 1, { ControlSource: '=IIf([CustomerType]="Store",[StoreName],[FirstName] & " " & [LastName])', FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.orange,
        TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false }),
      ctl('textBox', 'txtHeaderType', 4.4, 1.45, W - 5, 0.6, { ControlSource: '=[CustomerType] & " · " & [City]', FontName: FONT, FontSize: 10, ForeColor: C.ice, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(12.6, [tabs('tabCustomer', 0.6, 0.3, 18.8, 12, ['Details', 'Orders', 'Sales history'], [
      ...[
        valueCombo('CustomerType', 0.9, 1.4, 3.6, 'Store;Individual', 'Type', { AfterUpdate: 'mcrCustomers.StoreFields' }),
        field('AccountNumber', 4.8, 1.4, 3.4, { props: ro }, 'Account'), field('CustomerSince', 8.5, 1.4, 3.4, { props: { Format: 'shortDate' } }, 'Customer since'),
        field('CreditLimit', 12.2, 1.4, 3.4, { props: money0 }, 'Credit limit'),
        field('StoreName', 0.9, 2.9, 11, {}, 'Store name'),
        field('FirstName', 0.9, 4.4, 4.4), field('LastName', 5.6, 4.4, 4.6), field('Email', 10.5, 4.4, 8.3, {}, 'E-mail'),
        field('Phone', 0.9, 5.9, 4.4), field('AddressLine', 5.6, 5.9, 13.2, {}, 'Address'),
        field('City', 0.9, 7.4, 4.4), field('StateProvince', 5.6, 7.4, 4.6, {}, 'State / province'), field('PostalCode', 10.5, 7.4, 2.8, {}, 'Postal code'),
        combo('CountryCode', 13.6, 7.4, 5.2, 'SELECT CountryCode, CountryName FROM Countries ORDER BY CountryName', '0;2268', 'Country'),
        combo('TerritoryID', 0.9, 8.9, 4.4, 'SELECT TerritoryID, TerritoryName FROM Territories ORDER BY TerritoryName', '0;2268', 'Territory'),
        combo('SalesPersonID', 5.6, 8.9, 6, SELLERS, '0;3402', 'Sales representative'),
      ].map((c) => onPage(0, c)),
      onPage(1, subform('sfrOrders', 0.9, 1.4, 18.2, 10.6, 'sfrCustomerOrders', 'CustomerID')),
      onPage(2, chart('chtYears', 0.9, 1.4, 18.2, 10.6, { type: 'columnClustered', source: 'qryCustomerYearSales', axis: 'OrderYear', values: ['Sales'], title: 'Sales per year', format: '$#,##0',
        link: ['CustomerID', 'CustomerID'], series: [{ field: 'Sales', name: 'Sales', color: C.steel, dataLabels: true }] })),
    ])]),
    footer(1.2, [button('btnNew', 0.6, 0.15, 3.4, 'New customer', run(act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'cboCustomerType' }))),
      button('btnList', 4.2, 0.15, 3.4, 'Customer list', 'mcrNavigation.CustomerList', C.steel), close(W - 3.4)]),
  ], { Caption: 'Customer', OnCurrent: 'mcrCustomers.StoreFields' })));

  F.push(form('frmCustomerList', 'All customers with a search box', formDoc(query('qryCustomerList'), LW, [
    header(3.3, [...title('Customers', LW, 'Stores and riders who buy from us'),
      ctl('textBox', 'txtSearch', 12.6, 0.6, 5.6, 0.75, { ...box, FontSize: 11, ControlTipText: 'Part of a name, a city or an e-mail' }),
      button('btnSearch', 18.4, 0.55, 2.4, 'Search', '=search_customers()', C.orange, { Default: true }),
      button('btnAll', 21, 0.55, 2.4, 'Show all', run(act('ShowAllRecords')), C.steel),
      ...heads(2.6, [['Customer', 0.4, 6.4], ['Type', 7, 2.2], ['City', 9.4, 3.2], ['Country', 12.8, 3.2], ['Sales representative', 16.2, 4], ['Phone', 20.4, 3.2]])]),
    detail(0.75, [hidden('txtCustomerID', 'CustomerID'), cell('txtCustomerName', 'CustomerName', 0.4, 6.4, dblOpen('open_customer')), cell('txtCustomerType', 'CustomerType', 7, 2.2, { ForeColor: C.muted }),
      cell('txtCity', 'City', 9.4, 3.2), cell('txtCountryName', 'CountryName', 12.8, 3.2), cell('txtSalesPerson', 'SalesPerson', 16.2, 4, { ForeColor: C.muted }), cell('txtPhone', 'Phone', 20.4, 3.2)],
    C.white, { AlternateBackColor: C.snow }),
    footer(1.2, [label('lblHint', 0.6, 0.35, 14, 'Double-click a customer to open the card.'), close(LW - 3.4)]),
  ], { ...listForm, OrderBy: 'CustomerName', Caption: 'Customers' })));

  F.push(form('frmSalesTeam', 'Sales representatives against their yearly quota', formDoc(query('qrySalesPersonPerformance'), LW, [
    header(10.6, [...title('Sales Team', LW, 'Sales over the last 12 months against the yearly quota'),
      chart('chtQuota', 0.6, 2.3, LW - 1.2, 7.4, { type: 'combo', source: 'qrySalesPersonPerformance', axis: 'SalesPerson', values: ['SalesQuota', 'Sales12M'], title: 'Quota and sales, last 12 months', format: '$#,##0',
        series: [{ field: 'SalesQuota', name: 'Quota', type: 'column', color: C.ice }, { field: 'Sales12M', name: 'Sales', type: 'line', color: C.orange, marker: true }] }),
      ...heads(9.9, [['Sales representative', 0.4, 5], ['Territory', 5.6, 3.6], ['Region', 9.4, 3.2], ['Quota', 12.8, 2.8, 1], ['Sales', 15.8, 2.8, 1], ['Of quota', 18.8, 2, 1], ['Commission', 21, 2.6, 1]])]),
    detail(0.75, [cell('txtSalesPerson', 'SalesPerson', 0.4, 5, { FontWeight: 'bold' }), cell('txtTerritoryName', 'TerritoryName', 5.6, 3.6), cell('txtRegion', 'Region', 9.4, 3.2, { ForeColor: C.muted }),
      cell('txtSalesQuota', 'SalesQuota', 12.8, 2.8, money0), cell('txtSales12M', 'Sales12M', 15.8, 2.8, money0),
      cell('txtQuotaPct', 'QuotaPct', 18.8, 2, { ...pct, FormatConditions: fc({ op: 'greaterEqual', a: '1', fore: C.green, bold: true, back: C.paleGreen }, { op: 'less', a: '0.8', fore: C.red, bold: true, back: C.paleRed }) }),
      cell('txtCommission', 'Commission', 21, 2.6, money0)], C.white, { AlternateBackColor: C.snow }),
    footer(1.2, [close(LW - 3.4)]),
  ], { ...listForm, OrderBy: 'QuotaPct DESC', Caption: 'Sales Team' })));

  F.push(form('frmTerritories', 'Territories with their sales and representatives', formDoc(table('Territories'), W, [
    header(2.3, title('Territories', W, 'Where we sell')),
    detail(15.6, [
      field('TerritoryName', 0.6, 0.3, 6, { props: { FontWeight: 'bold', FontSize: 12 } }, 'Territory'),
      combo('CountryCode', 6.9, 0.3, 5, 'SELECT CountryCode, CountryName FROM Countries ORDER BY CountryName', '0;2268', 'Country'),
      valueCombo('Region', 12.2, 0.3, 4.6, 'North America;Europe;Pacific', 'Region'),
      chart('chtSales', 0.6, 1.9, 18.8, 6.8, { type: 'columnClustered', source: 'qrySalesByTerritory', axis: 'OrderYear', values: ['Sales'], title: 'Sales per year', format: '$#,##0',
        link: ['TerritoryName', 'TerritoryName'], series: [{ field: 'Sales', name: 'Sales', color: C.steel, dataLabels: true }] }),
      label('lblTeam', 0.6, 9, 8, 'SALES REPRESENTATIVES', { FontWeight: 'bold', ForeColor: C.steel }),
      subform('sfrTeam', 0.6, 9.6, 18.8, 5.6, 'sfrTerritoryTeam', 'TerritoryName'),
    ]),
    footer(1.2, [close(W - 3.4)]),
  ], { Caption: 'Territories', AllowAdditions: false })));

  // --- Production ---
  const PW = 21;
  F.push(form('frmProducts', 'Product card: details, stock, vendors, components, prices, reviews', formDoc(table('Products'), PW, [
    header(2.3, [...title('Product', PW),
      ctl('textBox', 'txtHeaderName', 4.4, 0.45, PW - 5, 1, { ControlSource: 'ProductName', FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.orange, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false }),
      ctl('textBox', 'txtHeaderNumber', 4.4, 1.45, PW - 5, 0.6, { ControlSource: 'ProductNumber', FontName: FONT, FontSize: 10, ForeColor: C.ice, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(13.4, [tabs('tabProduct', 0.6, 0.3, 19.8, 12.8, ['General', 'Inventory', 'Vendors', 'Components', 'Price history', 'Reviews'], [
      ...[
        field('ProductNumber', 0.9, 1.4, 4, {}, 'Number'), field('ProductName', 5.2, 1.4, 9.6, { props: { FontWeight: 'bold' } }, 'Name'), field('ProductID', 15.1, 1.4, 2.2, { props: ro }, 'ID'),
        combo('SubcategoryID', 0.9, 2.9, 6.6, 'SELECT ProductSubcategories.SubcategoryID, ProductSubcategories.SubcategoryName, ProductCategories.CategoryName FROM ProductSubcategories INNER JOIN ProductCategories ON ProductSubcategories.CategoryID = ProductCategories.CategoryID ORDER BY ProductCategories.CategoryName, ProductSubcategories.SubcategoryName', '0;2268;1701', 'Subcategory'),
        combo('ProductModelID', 7.8, 2.9, 5.4, 'SELECT ProductModelID, ModelName FROM ProductModels ORDER BY ModelName', '0;2835', 'Model'),
        field('Color', 13.5, 2.9, 3), field('Size', 16.8, 2.9, 2.4),
        field('StandardCost', 0.9, 4.4, 3.2, { props: money }, 'Standard cost'), field('ListPrice', 4.4, 4.4, 3.2, { props: { ...money, FontWeight: 'bold' } }, 'List price'),
        field('=[ListPrice]-[StandardCost]', 7.9, 4.4, 3.2, { name: 'txtMargin', props: { ...ro, ...money } }, 'Margin'),
        field('=IIf(Nz([ListPrice],0)=0,Null,([ListPrice]-[StandardCost])/[ListPrice])', 11.4, 4.4, 2.6, { name: 'txtMarginPct', props: { ...ro, ...pct,
          FormatConditions: fc({ op: 'less', a: '0.3', fore: C.red, bold: true }, { op: 'greaterEqual', a: '0.45', fore: C.green, bold: true }) } }, 'Margin %'),
        field('Weight', 14.3, 4.4, 2.4, { props: { TextAlign: 'right' } }, 'Weight (kg)'),
        field('SafetyStockLevel', 0.9, 5.9, 3.2, { props: { TextAlign: 'right' } }, 'Safety stock'), field('ReorderPoint', 4.4, 5.9, 3.2, { props: { TextAlign: 'right' } }, 'Reorder point'),
        field('DaysToManufacture', 7.9, 5.9, 3.2, { props: { TextAlign: 'right' } }, 'Days to build'),
        field('SellStartDate', 11.4, 5.9, 3.4, { props: { Format: 'shortDate' } }, 'On sale from'), field('SellEndDate', 15.1, 5.9, 3.4, { props: { Format: 'shortDate' } }, 'On sale until'),
        field('ProductLine', 0.9, 7.4, 4, { kind: 'listBox', height: 2.6, props: { RowSourceType: 'valueList', RowSource: 'R;Road;M;Mountain;T;Touring;S;Standard', ColumnCount: 2, ColumnWidths: '0;2268', BoundColumn: 1 } }, 'Product line'),
        valueCombo('Class', 5.2, 7.4, 3.4, 'H;High;M;Medium;L;Low', 'Class', { pairs: true }),
        valueCombo('Style', 8.9, 7.4, 3.4, "W;Women's;M;Men's;U;Universal", 'Style', { pairs: true }),
        check('MakeFlag', 13, 7.9, 'Made in our plant'), check('FinishedGoods', 13, 8.7, 'Finished good'), check('Discontinued', 13, 9.5, 'Discontinued'),
      ].map((c) => onPage(0, c)),
      onPage(1, subform('sfrInventory', 0.9, 1.4, 12.2, 10.6, 'sfrProductInventory', 'ProductID')),
      onPage(1, subform('sfrStock', 13.4, 1.4, 6.2, 2.2, 'sfrStockTotal', 'ProductID')),
      onPage(2, subform('sfrVendors', 0.9, 1.4, 18.6, 10.6, 'sfrProductVendors', 'ProductID')),
      onPage(3, subform('sfrComponents', 0.9, 1.4, 18.6, 10.6, 'sfrBillOfMaterials', 'ProductID', 'AssemblyID')),
      onPage(4, subform('sfrPrices', 0.9, 1.4, 8.6, 10.6, 'sfrPriceHistory', 'ProductID')),
      onPage(4, chart('chtPrices', 9.8, 1.4, 9.8, 10.6, { type: 'line', source: 'ListPriceHistory', axis: 'StartDate', values: ['ListPrice'], title: 'List price over time', format: '$#,##0',
        agg: 'max', link: ['ProductID', 'ProductID'], series: [{ field: 'ListPrice', name: 'List price', color: C.orange, marker: true }], extra: { ChartSource: table('ListPriceHistory'), ChartDateGroup: 'year' } })),
      onPage(5, subform('sfrReviews', 0.9, 1.4, 18.6, 10.6, 'sfrProductReviews', 'ProductID')),
    ])]),
    footer(1.2, [button('btnNew', 0.6, 0.15, 3.4, 'New product', run(act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'txtProductNumber' }))),
      button('btnReorder', 4.2, 0.15, 3.4, 'Reorder now', '=reorder_now()', C.green),
      button('btnCatalog', 7.8, 0.15, 3.6, 'Catalog report', run(preview('rptProductCatalog')), C.steel), close(PW - 3.4)]),
  ], { Caption: 'Product' })));

  F.push(form('frmProductList', 'All products with stock; category and low-stock filters', formDoc(query('qryProductList'), LW, [
    header(3.3, [...title('Products', LW, 'Red stock = below the reorder point'),
      ctl('comboBox', 'cboCategory', 11.4, 0.6, 4.6, 0.75, { RowSourceType: 'tableQuery', RowSource: 'SELECT CategoryID, CategoryName FROM ProductCategories ORDER BY CategoryName', ColumnCount: 2, ColumnWidths: '0;2268',
        BoundColumn: 1, LimitToList: true, ...box, FontSize: 11, ControlTipText: 'Show one category', AfterUpdate: '=filter_products()' }),
      ctl('toggleButton', 'tglLowStock', 16.2, 0.55, 3.4, 0.85, { Caption: 'Low stock only', FontName: FONT, FontSize: 10, FontWeight: 'bold', AfterUpdate: '=filter_products()' }),
      button('btnAll', 19.8, 0.55, 3.6, 'Show all', '=show_all_products()', C.steel),
      ...heads(2.6, [['Number', 0.4, 3], ['Product', 3.6, 6.6], ['Category', 10.4, 2.8], ['Subcategory', 13.4, 3.4], ['Price', 17, 2.2, 1], ['Stock', 19.4, 1.6, 1], ['Reorder', 21.2, 1.6, 1], ['Disc.', 23, 0.8]])]),
    detail(0.75, [hidden('txtProductID', 'ProductID'), cell('txtProductNumber', 'ProductNumber', 0.4, 3, { ForeColor: C.muted }),
      cell('txtProductName', 'ProductName', 3.6, 6.6, { ...dblOpen('open_product'), FormatConditions: fc({ op: 'expression', a: '[Discontinued]', fore: C.muted, italic: true }) }),
      cell('txtCategoryName', 'CategoryName', 10.4, 2.8), cell('txtSubcategoryName', 'SubcategoryName', 13.4, 3.4, { ForeColor: C.muted }), cell('txtListPrice', 'ListPrice', 17, 2.2, money),
      cell('txtStock', 'Stock', 19.4, 1.6, { TextAlign: 'right', FontWeight: 'bold', FormatConditions: fc({ op: 'expression', a: '[Stock]<[ReorderPoint] And Not [Discontinued]', fore: C.red, back: C.paleRed }) }),
      cell('txtReorderPoint', 'ReorderPoint', 21.2, 1.6, { TextAlign: 'right', ForeColor: C.muted }), ctl('checkBox', 'chkDiscontinued', 23.2, 0.15, 0.45, 0.45, { ControlSource: 'Discontinued' })],
    C.white, { AlternateBackColor: C.snow }),
    footer(1.2, [label('lblHint', 0.6, 0.35, 14, 'Double-click a product to open its card.'), close(LW - 3.4)]),
  ], { ...listForm, OrderBy: 'CategoryName, ProductName', Caption: 'Products' })));

  const WW = 25;
  const workStatus = 'IIf(IsNull([EndDate]),IIf([DueDate]<Date(),"Late","Open"),IIf([EndDate]>[DueDate],"Done late","Done"))';
  F.push(form('frmWorkOrders', 'Work orders of the plant; Complete button per row', formDoc(table('WorkOrders'), WW, [
    header(3.3, [...title('Work Orders', WW, 'What the plant builds, and what it scraps'),
      ctl('optionGroup', 'grpShow', 13.6, 0.5, 10.8, 1.1, { DefaultValue: '1', BorderStyle: 'transparent', BackStyle: 'transparent', AfterUpdate: '=filter_work_orders()' },
        ['All', 'Open', 'Late', 'Done'].map((c, i) => ctl('toggleButton', `tgl${c}`, 13.7 + i * 2.65, 0.6, 2.55, 0.85, { Caption: c, OptionValue: i + 1, FontName: FONT, FontSize: 10, FontWeight: 'bold' }))),
      ...heads(2.6, [['WO #', 0.4, 1.6], ['Product', 2.2, 6.4], ['Qty', 8.8, 1.4, 1], ['Scrap', 10.4, 1.4, 1], ['Started', 12, 2.4], ['Due', 14.6, 2.4], ['Finished', 17.2, 2.4], ['Status', 19.8, 2.2]])]),
    detail(0.8, [cell('txtWorkOrderID', 'WorkOrderID', 0.4, 1.6, { ForeColor: C.muted }),
      ctl('comboBox', 'cboProductID', 2.2, 0.08, 6.4, 0.62, { ControlSource: 'ProductID', RowSourceType: 'tableQuery', RowSource: 'SELECT ProductID, ProductName FROM Products WHERE MakeFlag = True ORDER BY ProductName', ColumnCount: 2, ColumnWidths: '0;3402',
        BoundColumn: 1, LimitToList: true, ...box, BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true }),
      cell('txtOrderQty', 'OrderQty', 8.8, 1.4, { TextAlign: 'right' }), cell('txtScrappedQty', 'ScrappedQty', 10.4, 1.4, { TextAlign: 'right', FormatConditions: fc({ op: 'greater', a: '0', fore: C.orange, bold: true }) }),
      cell('txtStartDate', 'StartDate', 12, 2.4, { Format: 'shortDate' }), cell('txtDueDate', 'DueDate', 14.6, 2.4, { Format: 'shortDate' }), cell('txtEndDate', 'EndDate', 17.2, 2.4, { Format: 'shortDate', BorderStyle: 'solid', BorderColor: C.line, BackStyle: 'normal', BackColor: C.white }),
      cell('txtStatus', `=${workStatus}`, 19.8, 2.2, { FontWeight: 'bold', Locked: true, FormatConditions: fc({ op: 'equal', a: '"Late"', fore: C.red, back: C.paleRed }, { op: 'equal', a: '"Open"', fore: C.steel }, { op: 'equal', a: '"Done late"', fore: C.amber }, { op: 'equal', a: '"Done"', fore: C.green }) }),
      ctl('commandButton', 'btnDone', 22.2, 0.08, 2.4, 0.64, { Caption: 'Complete', FontName: FONT, FontSize: 9, FontWeight: 'bold', ForeColor: C.white, BackColor: C.green, BorderStyle: 'transparent', Shape: 'rounded', OnClick: '=complete_work_order()' })],
    C.white, { AlternateBackColor: C.snow }),
    footer(1.2, [label('lblHint', 0.6, 0.35, 16, 'Type a finish date, or click Complete to finish a work order today.'), close(WW - 3.4)]),
  ], { DefaultView: 'continuous', AllowAdditions: false, OrderBy: 'StartDate DESC', Caption: 'Work Orders' })));

  // --- Purchasing ---
  F.push(form('frmVendors', 'Vendor card: rating, products, purchase orders, performance', formDoc(table('Vendors'), W, [
    header(2.3, [...title('Vendor', W),
      ctl('textBox', 'txtHeaderName', 4.4, 0.45, W - 5, 1, { ControlSource: 'VendorName', FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.orange, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(13.6, [
      field('VendorName', 0.6, 0.3, 8, { props: { FontWeight: 'bold' } }, 'Name'), field('AccountNumber', 8.9, 0.3, 4, {}, 'Account'),
      check('Preferred', 13.3, 0.95, 'Preferred'), check('Active', 16.3, 0.95, 'Active'),
      field('Website', 0.6, 1.8, 8), field('City', 8.9, 1.8, 4),
      combo('CountryCode', 13.2, 1.8, 6.2, 'SELECT CountryCode, CountryName FROM Countries ORDER BY CountryName', '0;2268', 'Country'),
      label('lblCreditRating', 0.6, 3.3, 8, 'Credit rating'),
      ctl('optionGroup', 'grpCreditRating', 0.6, 3.85, 18.8, 0.9, { ControlSource: 'CreditRating', BorderStyle: 'solid', BorderColor: C.line, BackStyle: 'normal', BackColor: C.white },
        ['Superior', 'Excellent', 'Above average', 'Average', 'Below average'].map((c, i) => ctl('optionButton', `optRating${i + 1}`, 0.9 + i * 3.7, 4.1, 0.45, 0.45, { OptionValue: i + 1 },
          [label(`lblRating${i + 1}`, 1.5 + i * 3.7, 4.05, 3, c, { ForeColor: C.ink, FontSize: 10 })]))),
      tabs('tabVendor', 0.6, 5.1, 18.8, 8.2, ['Products', 'Purchase orders', 'Performance'], [
        onPage(0, subform('sfrProducts', 0.9, 6.2, 18.2, 6.8, 'sfrVendorProducts', 'VendorID')),
        onPage(1, subform('sfrOrders', 0.9, 6.2, 18.2, 6.8, 'sfrVendorOrders', 'VendorID')),
        onPage(2, subform('sfrStats', 0.9, 6.2, 18.2, 3.2, 'sfrVendorStats', 'VendorID')),
      ]),
    ]),
    footer(1.2, [button('btnNew', 0.6, 0.15, 3.4, 'New vendor', run(act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'txtVendorName' }))),
      button('btnDirectory', 4.2, 0.15, 4, 'Vendor directory', run(preview('rptVendorDirectory')), C.steel), close(W - 3.4)]),
  ], { Caption: 'Vendor', OrderBy: 'VendorName' })));

  F.push(form('frmPurchaseOrders', 'Purchase order with its lines; approve and receive', formDoc(table('PurchaseOrders'), W, [
    header(2.3, [...title('Purchase Order', W),
      ctl('textBox', 'txtHeaderNumber', W - 6.6, 0.45, 6, 1, { ControlSource: '="PO " & Format([PurchaseOrderID],"00000")', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.orange, TextAlign: 'right', BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(12.4, [
      field('PurchaseOrderID', 0.6, 0.3, 2.2, { props: { ...ro, TabStop: false } }, 'PO #'),
      combo('VendorID', 3.1, 0.3, 8, 'SELECT VendorID, VendorName FROM Vendors WHERE Active = True ORDER BY VendorName', '0;4536', 'Vendor'),
      field('Status', 11.4, 0.3, 3.6, { name: 'cboStatus', kind: 'comboBox', props: { RowSourceType: 'valueList', RowSource: 'Pending;Approved;Rejected;Complete', ColumnCount: 1, LimitToList: true, FontWeight: 'bold',
        FormatConditions: fc({ op: 'equal', a: '"Pending"', fore: C.amber }, { op: 'equal', a: '"Approved"', fore: C.steel }, { op: 'equal', a: '"Rejected"', fore: C.red }, { op: 'equal', a: '"Complete"', fore: C.green }) } }),
      field('Freight', 15.3, 0.3, 4.1, { props: money }),
      field('OrderDate', 0.6, 1.8, 3.4, { props: { Format: 'shortDate', DefaultValue: 'Date()' } }, 'Ordered'), field('ShipDate', 4.3, 1.8, 3.4, { props: { Format: 'shortDate' } }, 'Received'),
      combo('EmployeeID', 8, 1.8, 6, 'SELECT EmployeeID, [FirstName] & " " & [LastName] AS Buyer FROM Employees WHERE JobTitle = "Buyer" OR JobTitle = "Purchasing Manager" ORDER BY LastName', '0;3402', 'Buyer'),
      combo('ShipMethodID', 14.3, 1.8, 5.1, 'SELECT ShipMethodID, ShipMethodName FROM ShipMethods ORDER BY ShipMethodName', '0;2835', 'Ship via'),
      subform('sfrLines', 0.6, 3.4, 18.8, 8.6, 'sfrPOLines', 'PurchaseOrderID'),
    ]),
    footer(1.2, [button('btnNew', 0.6, 0.15, 3, 'New PO', run(act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'cboVendorID' }))),
      button('btnApprove', 3.8, 0.15, 3, 'Approve', run(iff('[Forms]![frmPurchaseOrders]![Status]="Pending"',
        [act('SetValue', { Item: '[Forms]![frmPurchaseOrders]![Status]', Expression: '"Approved"' }), act('SaveRecord')],
        [act('MessageBox', { Message: 'Only a pending purchase order can be approved.', Type: 'information', Title: 'Purchasing' })])), C.steel),
      button('btnReceive', 7, 0.15, 3.2, 'Receive all', '=receive_po()', C.green),
      button('btnPrint', 10.4, 0.15, 3, 'Print PO', run(act('SaveRecord'), preview('rptPurchaseOrder', '[PurchaseOrderID]=[Forms]![frmPurchaseOrders]![PurchaseOrderID]'))),
      close(W - 3.4)]),
  ], { Caption: 'Purchase Order', OrderBy: 'PurchaseOrderID DESC' })));

  // --- People ---
  F.push(form('frmEmployees', 'Employee card: job, personal, pay, team', formDoc(table('Employees'), W, [
    header(2.3, [ctl('textBox', 'txtHeaderName', 0.6, 0.3, W - 1.2, 1, { ControlSource: '=[FirstName] & " " & [LastName]', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.white, BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false }),
      ctl('textBox', 'txtHeaderTitle', 0.6, 1.3, W - 1.2, 0.6, { ControlSource: 'JobTitle', FontName: FONT, FontSize: 10, ForeColor: C.ice, BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false })]),
    detail(12.8, [
      field('EmployeeID', 0.6, 0.3, 2, { props: { ...ro, TabStop: false } }, 'ID'), field('FirstName', 2.9, 0.3, 5), field('LastName', 8.2, 0.3, 5.4),
      check('Active', 14.2, 0.95, 'Active'), check('Salaried', 16.6, 0.95, 'Salaried'),
      tabs('tabEmployee', 0.6, 1.9, 18.8, 10.6, ['Job', 'Personal', 'Pay', 'Team'], [
        ...[field('JobTitle', 0.9, 3, 8, {}, 'Job title'),
          combo('DepartmentID', 9.2, 3, 5, 'SELECT DepartmentID, DepartmentName FROM Departments ORDER BY DepartmentName', '0;2835', 'Department'),
          field('HireDate', 14.5, 3, 4.6, { props: { Format: 'mediumDate' } }, 'Hired'),
          combo('ManagerID', 0.9, 4.5, 8, 'SELECT EmployeeID, [LastName] & ", " & [FirstName] AS Name, JobTitle FROM Employees ORDER BY LastName, FirstName', '0;2835;2835', 'Manager'),
          field('=DateDiff("yyyy",[HireDate],Date())', 9.2, 4.5, 3, { name: 'txtYears', props: { ...ro, TextAlign: 'right' } }, 'Years of service'),
          field('Email', 0.9, 6, 8, {}, 'E-mail'), field('Phone', 9.2, 6, 5),
          field('VacationHours', 0.9, 7.5, 3.4, { props: { TextAlign: 'right', FormatConditions: fc({ op: 'greater', a: '80', fore: C.amber, bold: true }) } }, 'Vacation (h)'),
          field('SickLeaveHours', 4.6, 7.5, 3.4, { props: { TextAlign: 'right' } }, 'Sick leave (h)'),
        ].map((c) => onPage(0, c)),
        ...[field('NationalIDNumber', 0.9, 3, 4.4, {}, 'National ID'), field('BirthDate', 5.6, 3, 3.8, { props: { Format: 'mediumDate' } }, 'Born'),
          field('=DateDiff("yyyy",[BirthDate],Date())', 9.7, 3, 2.2, { name: 'txtAge', props: { ...ro, TextAlign: 'right' } }, 'Age'),
          valueCombo('Gender', 12.2, 3, 3, 'M;Male;F;Female', 'Gender', { pairs: true }), valueCombo('MaritalStatus', 15.5, 3, 3.6, 'M;Married;S;Single', 'Marital status', { pairs: true }),
        ].map((c) => onPage(1, c)),
        onPage(2, subform('sfrPay', 0.9, 3, 10.6, 9.2, 'sfrPayHistory', 'EmployeeID')),
        onPage(2, button('btnRaise', 11.8, 3, 7.3, 'Give a raise…', '=give_raise()', C.green)),
        onPage(2, chart('chtPay', 11.8, 4.2, 7.3, 8, { type: 'line', source: 'PayHistory', axis: 'RateChangeDate', values: ['Rate'], title: 'Hourly rate', agg: 'max', link: ['EmployeeID', 'EmployeeID'],
          series: [{ field: 'Rate', name: 'Rate', color: C.green, marker: true }], extra: { ChartSource: table('PayHistory'), ChartDateGroup: 'year' } })),
        onPage(3, label('lblTeam', 0.9, 3, 12, 'People who report to this employee', { FontWeight: 'bold', ForeColor: C.steel })),
        onPage(3, subform('sfrTeam', 0.9, 3.6, 18.2, 8.6, 'sfrStaffList', 'EmployeeID', 'ManagerID')),
      ]),
    ]),
    footer(1.2, [button('btnNew', 0.6, 0.15, 3.6, 'New employee', run(act('GoToRecord', { Record: 'new' }), act('GoToControl', { ControlName: 'txtFirstName' }))),
      button('btnDirectory', 4.4, 0.15, 4, 'Staff directory', run(preview('rptEmployeeDirectory')), C.steel), close(W - 3.4)]),
  ], { Caption: 'Employee', OrderBy: 'LastName, FirstName' })));

  F.push(form('frmDepartments', 'Departments and their staff', formDoc(table('Departments'), W, [
    header(2.3, title('Departments', W, 'Browse with the record buttons below')),
    detail(12, [field('DepartmentName', 0.6, 0.3, 8, { props: { FontWeight: 'bold', FontSize: 12 } }, 'Department'),
      valueCombo('GroupName', 8.9, 0.3, 10.5, 'Executive General and Administration;Inventory Management;Manufacturing;Quality Assurance;Research and Development;Sales and Marketing', 'Group', { LimitToList: false }),
      subform('sfrStaff', 0.6, 2, 18.8, 9.6, 'sfrStaffList', 'DepartmentID')]),
    footer(1.2, [close(W - 3.4)]),
  ], { Caption: 'Departments', OrderBy: 'DepartmentName' })));

  // --- Menus, dashboard, dialogs ---
  const DW = 28;
  const dash = (name, col, row, o) => chart(name, 0.5 + col * 9.15, 0.4 + row * 7.4, 8.9, 7.1, o);
  F.push(form('frmDashboard', 'Six charts on sales, production and staff', formDoc(null, DW, [
    header(2.3, title('Dashboard', DW, 'Summit Cycles at a glance')),
    detail(15.3, [
      dash('chtMonthly', 0, 0, { type: 'area', source: 'qrySalesByMonth', axis: 'YearMonth', values: ['Sales', 'GrossMargin'], title: 'Sales and margin per month', format: '$#,##0',
        series: [{ field: 'Sales', name: 'Sales', color: C.steel }, { field: 'GrossMargin', name: 'Gross margin', color: C.orange }] }),
      dash('chtRegions', 1, 0, { type: 'doughnut', source: 'qrySalesByTerritory', axis: 'Region', values: ['Sales'], title: 'Sales per region', showLegend: true }),
      dash('chtCategories', 2, 0, { type: 'columnStacked', source: 'qrySalesByCategory', axis: 'OrderYear', legend: 'CategoryName', values: ['Sales'], title: 'Sales per category and year', format: '$#,##0' }),
      dash('chtTopProducts', 0, 1, { type: 'barClustered', source: 'qryTopProducts', axis: 'ProductName', values: ['Sales'], title: 'Top 20 products ($ millions)', series: [{ field: 'Sales', name: 'Sales', color: C.navy }], extra: { AxisUnits: 'millions' } }),
      dash('chtScrap', 1, 1, { type: 'pareto', source: 'qryScrapByReason', axis: 'ReasonName', values: ['Scrapped'], title: 'Scrapped units per reason' }),
      dash('chtHeadcount', 2, 1, { type: 'barClustered', source: 'qryHeadcount', axis: 'DepartmentName', values: ['Headcount'], title: 'Staff per department', series: [{ field: 'Headcount', name: 'Staff', color: C.green, dataLabels: true }] }),
    ]),
  ], { NavigationButtons: false, Caption: 'Dashboard' })));

  F.push(form('frmWorkspace', 'Navigation form: the daily screens in tabs', formDoc(null, 30, [
    header(1.5, [ctl('label', 'lblTitle', 0.6, 0.25, 20, 1, { Caption: 'Summit Cycles workspace', FontName: FONT, FontSize: 16, FontWeight: 'bold', ForeColor: C.white })]),
    detail(18, [ctl('navigationControl', 'navMain', 0.3, 0.3, 29.4, 17.4, { NavigationTargets: ['Dashboard|form:frmDashboard', 'Orders|form:frmOrderList', 'Products|form:frmProductList',
      'Work orders|form:frmWorkOrders', 'Sales team|form:frmSalesTeam', 'Customers|form:frmCustomerList'], FontName: FONT, FontSize: 10 })]),
  ], { NavigationButtons: false, Caption: 'Workspace' })));

  F.push(form('frmReportCenter', 'Dialog: pick a report and a year, then preview it', formDoc(null, 16, [
    header(1.6, [ctl('label', 'lblTitle', 0.6, 0.3, 14.8, 1, { Caption: 'Report Center', FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.white })]),
    detail(10.4, [
      ctl('optionGroup', 'grpReport', 0.6, 0.4, 14.8, 7.4, { DefaultValue: '1', BorderStyle: 'solid', BorderColor: C.line, BackStyle: 'normal', BackColor: C.white },
        REPORT_CHOICES.map(([c], i) => {
          const x = 1 + (i >= 6 ? 7.3 : 0), y = 0.8 + (i % 6) * 1.1;
          return ctl('optionButton', `optReport${i + 1}`, x, y, 0.45, 0.45, { OptionValue: i + 1 }, [label(`lblReport${i + 1}`, x + 0.6, y - 0.05, 6.4, c, { ForeColor: C.ink, FontSize: 10 })]);
        })),
      field('', 0.6, 8.1, 4.6, { name: 'cboYear', kind: 'comboBox', props: { RowSourceType: 'valueList', RowSource: DATES.years.join(';'), ColumnCount: 1, LimitToList: true } }, 'Year (sales reports; empty = all)'),
      button('btnPreview', 7.6, 8.6, 3.8, 'Preview', 'mcrReports.Preview', C.orange, { Default: true }),
      button('btnClose', 11.6, 8.6, 3.8, 'Close', run(act('CloseWindow')), C.slate, { Cancel: true }),
    ]),
  ], { PopUp: true, Modal: true, BorderStyle: 'dialog', AutoCenter: true, NavigationButtons: false, Caption: 'Report Center' })));

  F.push(form('frmAbout', 'About this demo database', formDoc(null, 13, [
    detail(7.6, [
      ctl('image', 'imgLogo', 0.6, 0.6, 3.2, 3.2, { PictureType: 'shared', Picture: 'summit-logo', SizeMode: 'zoom' }),
      ctl('label', 'lblName', 4.2, 0.6, 8.2, 1, { Caption: 'Summit Cycles', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.navy }),
      // ponytail: a label does not wrap its text, so one label per line
      ...['A demo database for BaseCraft:', 'a fictional bike maker with sales,', 'production, purchasing and people.', 'Every company, person and figure', 'in it is made up.']
        .map((line, i) => ctl('label', `lblText${i}`, 4.2, 1.7 + i * 0.55, 8.2, 0.55, { Caption: line, FontName: FONT, FontSize: 10, ForeColor: C.ink })),
      ...['Buttons run macros and Python code: click Enable Content', 'in the security bar when BaseCraft asks.']
        .map((line, i) => ctl('label', `lblNote${i}`, 0.6, 4.8 + i * 0.5, 11.8, 0.5, { Caption: line, FontName: FONT, FontSize: 9, FontItalic: true, ForeColor: C.muted })),
      button('btnOK', 9.4, 6.2, 3, 'OK', run(act('CloseWindow')), C.navy, { Default: true, Cancel: true }),
    ], C.white),
  ], { PopUp: true, Modal: true, BorderStyle: 'dialog', AutoCenter: true, NavigationButtons: false, Caption: 'About Summit Cycles' })));

  // The menu reads its figures from qryDashboard: they show even while content is disabled
  const MW = 24;
  const kpi = (name, i, caption, src, props = {}) => {
    const x = 0.6 + i * 4.6;
    return [ctl('rectangle', `box${name}`, x, 0.4, 4.3, 2.4, { BackColor: C.white, BackStyle: 'normal', BorderStyle: 'solid', BorderColor: C.line }),
      label(`lbl${name}`, x + 0.3, 0.6, 3.8, caption, { FontWeight: 'bold', FontSize: 8.5, ForeColor: C.steel }),
      ctl('textBox', `txt${name}`, x + 0.3, 1.25, 3.8, 1.1, { ControlSource: src, FontName: FONT, FontSize: 15, FontWeight: 'bold', ForeColor: C.navy, BorderStyle: 'transparent', BackStyle: 'transparent', Locked: true, TabStop: false, ...props })];
  };
  const area = (caption, col, items) => {
    const x = 0.6 + col * 5.8;
    return [label(`lblArea${col}`, x, 3.4, 5.4, caption, { FontWeight: 'bold', FontSize: 10, ForeColor: C.steel }),
      ...items.map(([cap, target], i) => button(`btn${target}`, x, 4.05 + i * 1.05, 5.4, cap, `mcrNavigation.${target}`, [C.navy, C.slate, C.steel, C.slate][col]))];
  };
  F.push(form('frmMainMenu', 'Startup menu with the key figures', formDoc(query('qryDashboard'), MW, [
    header(3.2, [
      ctl('image', 'imgLogo', 0.6, 0.35, 2.5, 2.5, { PictureType: 'shared', Picture: 'summit-logo', SizeMode: 'zoom' }),
      ctl('label', 'lblTitle', 3.5, 0.45, 16, 1.3, { Caption: 'Summit Cycles', FontName: FONT, FontSize: 28, FontWeight: 'bold', ForeColor: C.white }),
      ctl('label', 'lblSubtitle', 3.5, 1.85, 18, 0.7, { Caption: 'Bikes, parts and gear · sales, production, purchasing and people', FontName: FONT, FontSize: 11, ForeColor: C.ice }),
    ]),
    detail(13.6, [
      ...kpi('Sales', 0, 'SALES, LAST 12 MONTHS', 'Sales12M', money0),
      ...kpi('Margin', 1, 'MARGIN, LAST 12 MONTHS', 'Margin12M', money0),
      ...kpi('OpenOrders', 2, 'ORDERS TO SHIP', 'OpenOrders'),
      ...kpi('LowStock', 3, 'PRODUCTS TO REORDER', 'LowStock', { FormatConditions: fc({ op: 'greater', a: '0', fore: C.orange }) }),
      ...kpi('LateWork', 4, 'LATE WORK ORDERS', 'LateWorkOrders', { FormatConditions: fc({ op: 'greater', a: '0', fore: C.red }) }),
      ...area('SALES', 0, [['Sales orders', 'Orders'], ['Order list', 'OrderList'], ['Find orders…', 'OrderSearch'], ['Customers', 'Customers'], ['Customer list', 'CustomerList'], ['Sales team', 'SalesTeam'], ['Territories', 'Territories']]),
      ...area('PRODUCTION', 1, [['Products', 'Products'], ['Product list', 'ProductList'], ['Work orders', 'WorkOrders']]),
      ...area('PURCHASING', 2, [['Vendors', 'Vendors'], ['Purchase orders', 'PurchaseOrders']]),
      ...area('PEOPLE', 3, [['Employees', 'Employees'], ['Departments', 'Departments']]),
      ...[['Dashboard', 'Dashboard'], ['Workspace', 'Workspace'], ['Report Center…', 'ReportCenter']].map(([cap, target], i) =>
        button(`btn${target}`, 6.4 + i * 5.8, 8.4 + 0.15, 5.4, cap, `mcrNavigation.${target}`, C.orange)),
      label('lblMore', 6.4, 7.75, 12, 'OVERVIEW', { FontWeight: 'bold', FontSize: 10, ForeColor: C.steel }),
      button('btnAbout', 6.4, 9.75, 5.4, 'About…', 'mcrNavigation.About', C.muted),
    ]),
    footer(1.2, [label('lblHint', 0.6, 0.35, 16, 'Demo database · F11 shows the Navigation Pane · buttons need Enable Content'),
      button('btnExit', MW - 3.4, 0.15, 2.8, 'Exit', run(act('CloseDatabase')), C.navy)]),
  ], { NavigationButtons: false, AllowAdditions: false, AllowEdits: false, AllowDeletions: false, Caption: 'Summit Cycles' })));
  return F;
}

// --- Reports ---
const RW = 18.95, LRW = 27.65;   // A4 less 1 cm margins: 19 cm and 27.7 cm round one twip past the printable width
const rLabel = (name, left, top, width, caption, extra = {}) => ctl('label', name, left, top, width, 0.5, { Caption: caption, FontName: FONT, FontSize: 8.5, FontWeight: 'bold', ForeColor: C.steel, ...extra });
const rBox = (name, src, left, top, width, extra = {}) => ctl('textBox', name, left, top, width, 0.5, { ControlSource: src, FontName: FONT, FontSize: 9, ForeColor: C.ink, BorderStyle: 'transparent', BackStyle: 'transparent', ...extra });
const rule = (name, top, width, color = C.line) => ctl('line', name, 0, top, width, 0, { BorderColor: color, BorderWidth: 1 });
const band = (kind, h, controls, props = {}, groupLevel) => ({ kind, height: cm(h), props, controls, ...(groupLevel === undefined ? {} : { groupLevel }) });
const level = (expression, header = false, footer = false, keepTogether = 'no', order = 'asc') => ({ expression, order, header, footer, keepTogether });
const page = (orientation) => ({ orientation, paper: 'a4', margins: { top: 567, right: 567, bottom: 567, left: 567 } });
const reportHeader = (width, caption, sub, extra = [], h = 2.4) => band('reportHeader', h, [
  ctl('rectangle', 'boxBanner', 0, 0, width, 2, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
  ctl('image', 'imgLogo', 0.3, 0.25, 1.5, 1.5, { PictureType: 'shared', Picture: 'summit-logo', SizeMode: 'zoom' }),
  ctl('label', 'lblTitle', 2.1, 0.25, 14, 0.9, { Caption: caption, FontName: FONT, FontSize: 18, FontWeight: 'bold', ForeColor: C.white }),
  ctl('label', 'lblSub', 2.1, 1.15, 14, 0.55, { Caption: sub, FontName: FONT, FontSize: 9, ForeColor: C.ice }),
  ctl('textBox', 'txtToday', width - 5.5, 0.4, 5.2, 0.5, { ControlSource: '=Date()', Format: 'longDate', TextAlign: 'right', FontName: FONT, FontSize: 8.5, ForeColor: C.ice, BorderStyle: 'transparent', BackStyle: 'transparent' }),
  ...extra,
]);
const pageFooter = (width) => band('pageFooter', 0.8, [rule('linFoot', 0.1, width),
  ctl('label', 'lblBrand', 0, 0.25, 8, 0.45, { Caption: 'Summit Cycles · demo data', FontName: FONT, FontSize: 7.5, ForeColor: C.muted }),
  rBox('txtPage', '="Page " & [Page] & " of " & [Pages]', width - 5, 0.25, 5, { TextAlign: 'right', FontSize: 7.5, ForeColor: C.muted })]);
const pageHeader = (width, cols) => band('pageHeader', 0.75, [...cols.map(([c, l, w, align], i) => rLabel(`h${i}`, l, 0.1, w, c, align ? { TextAlign: align } : {})), rule('linHead', 0.65, width, C.orange)]);
const groupBar = (width, src, extra = [], h = 1) => [ctl('rectangle', 'boxGroup', 0, 0.15, width, h - 0.25, { BackColor: C.ice, BackStyle: 'normal', BorderStyle: 'transparent' }),
  rBox('txtGroup', src, 0.3, 0.25, 12, { FontSize: 11, FontWeight: 'bold', ForeColor: C.navy }), ...extra];
const reportDoc = (source, width, grouping, sections, more = {}) => ({ formatVersion: '1.0', recordSource: source, props: { Width: cm(width), grouping, pageSetup: page(width > 20 ? 'landscape' : 'portrait'), ...more }, sections });
const report = (name, description, doc) => ({ op: 'report.create', name, layout: 'doc', description, doc });
const rchart = (name, left, top, width, height, o) => chart(name, left, top, width, height, { ...o, extra: { ChartBorderStyle: 'transparent', ...o.extra } });
const R$ = { Format: 'currency', TextAlign: 'right' };
const R$0 = { Format: 'currency', DecimalPlaces: '0', TextAlign: 'right' };

export function reports() {
  const R = [];
  R.push(report('srptVendorProducts', 'Products a vendor sells (subreport)', reportDoc(query('qryVendorProducts'), 17, [level('ProductName')], [
    band('reportHeader', 0.6, [rLabel('hNumber', 0, 0.05, 3, 'Number'), rLabel('hProduct', 3.2, 0.05, 8, 'Product'), rLabel('hPrice', 11.4, 0.05, 2.6, 'Price', { TextAlign: 'right' }), rLabel('hLead', 14.2, 0.05, 2.6, 'Lead (days)', { TextAlign: 'right' })]),
    band('detail', 0.5, [rBox('txtNumber', 'ProductNumber', 0, 0, 3, { ForeColor: C.muted }), rBox('txtProduct', 'ProductName', 3.2, 0, 8), rBox('txtPrice', 'StandardPrice', 11.4, 0, 2.6, R$), rBox('txtLead', 'AverageLeadTime', 14.2, 0, 2.6, { TextAlign: 'right' })]),
  ])));

  // The order on screen in frmSalesOrders (a query parameter, as in Access; asked for when the form is closed): one page per order
  // for all 10,000+ orders would pass the preview's page limit
  R.push(report('rptInvoice', 'Invoice of the order shown in frmSalesOrders', reportDoc({ kind: 'sql', sql: 'SELECT * FROM qryInvoiceLines WHERE qryInvoiceLines.SalesOrderID = [Forms]![frmSalesOrders]![SalesOrderID]' }, RW, [level('SalesOrderID', true, true, 'wholeGroup'), level('ProductName')], [
    band('groupHeader', 7.4, [
      ctl('rectangle', 'boxBanner', 0, 0, RW, 2.2, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
      ctl('image', 'imgLogo', 0.3, 0.25, 1.7, 1.7, { PictureType: 'shared', Picture: 'summit-logo', SizeMode: 'zoom' }),
      ctl('label', 'lblCompany', 2.3, 0.3, 9, 0.9, { Caption: 'Summit Cycles', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.white }),
      ctl('label', 'lblAddr', 2.3, 1.25, 9, 0.5, { Caption: '1 Ridge Road · Bothell, WA 98011 · demo data', FontName: FONT, FontSize: 8.5, ForeColor: C.ice }),
      rBox('txtInvNo', '="INVOICE " & [OrderNumber]', RW - 8, 0.6, 7.6, { TextAlign: 'right', FontSize: 15, FontWeight: 'bold', ForeColor: C.orange }),
      rLabel('lblBill', 0.3, 2.6, 4, 'BILL TO'), rBox('txtCustomer', 'CustomerName', 0.3, 3.1, 9, { FontSize: 11.5, FontWeight: 'bold' }),
      rBox('txtAddress', 'AddressLine', 0.3, 3.65, 9), rBox('txtCity', 'CityLine', 0.3, 4.15, 9), rBox('txtCountry', 'CountryName', 0.3, 4.65, 9),
      rBox('txtAccount', '="Account " & [AccountNumber]', 0.3, 5.2, 9, { ForeColor: C.muted }),
      ...[['Order date', '=Format([OrderDate],"mmmm d, yyyy")'], ['Due date', '=Format([DueDate],"mmmm d, yyyy")'], ['Ship via', 'ShipMethodName'], ['Your PO', 'PurchaseOrderNumber']].flatMap(([c, src], i) => [
        rLabel(`lblInfo${i}`, 11, 2.6 + i * 0.6, 3, c), rBox(`txtInfo${i}`, src, 14, 2.6 + i * 0.6, 4.7, { TextAlign: 'right' })]),
      rLabel('hNumber', 0.3, 6.5, 3, 'Number'), rLabel('hItem', 3.4, 6.5, 6.8, 'Item'), rLabel('hQty', 10.4, 6.5, 1.4, 'Qty', { TextAlign: 'right' }),
      rLabel('hPrice', 12, 6.5, 2.4, 'Unit price', { TextAlign: 'right' }), rLabel('hDisc', 14.6, 6.5, 1.4, 'Disc.', { TextAlign: 'right' }), rLabel('hTotal', 16.2, 6.5, 2.5, 'Amount', { TextAlign: 'right' }),
      rule('linHead', 7.1, RW, C.orange),
    ], { ForceNewPage: 'before' }, 0),
    band('detail', 0.55, [rBox('txtNumber', 'ProductNumber', 0.3, 0.02, 3, { ForeColor: C.muted }), rBox('txtProduct', 'ProductName', 3.4, 0.02, 6.8), rBox('txtQty', 'OrderQty', 10.4, 0.02, 1.4, { TextAlign: 'right' }),
      rBox('txtPrice', 'UnitPrice', 12, 0.02, 2.4, R$), rBox('txtDisc', 'UnitPriceDiscount', 14.6, 0.02, 1.4, { Format: 'percent', DecimalPlaces: '0', TextAlign: 'right' }), rBox('txtTotal', 'LineTotal', 16.2, 0.02, 2.5, R$)]),
    band('groupFooter', 4, [rule('linSum', 0.15, RW),
      ...[['Subtotal', '=Sum([LineTotal])'], ['Tax', 'TaxAmt'], ['Freight', 'Freight']].flatMap(([c, src], i) => [rLabel(`lblSum${i}`, 11.6, 0.35 + i * 0.55, 3.6, c, { TextAlign: 'right', ForeColor: C.muted }),
        rBox(`txtSum${i}`, src, 15.4, 0.35 + i * 0.55, 3.3, R$)]),
      ctl('rectangle', 'boxTotal', 11.2, 2.1, 7.8, 0.9, { BackColor: C.ice, BackStyle: 'normal', BorderStyle: 'transparent' }),
      rLabel('lblTotal', 11.6, 2.3, 3.6, 'TOTAL DUE', { TextAlign: 'right', FontSize: 10, ForeColor: C.navy }),
      rBox('txtDue', '=Sum([LineTotal])+[TaxAmt]+[Freight]', 15.4, 2.25, 3.3, { ...R$, FontSize: 12, FontWeight: 'bold', ForeColor: C.navy }),
      ctl('label', 'lblThanks', 0.3, 3.3, 10, 0.5, { Caption: 'Thank you for riding with Summit Cycles.', FontName: FONT, FontSize: 9, FontItalic: true, ForeColor: C.muted }),
    ], {}, 0),
    pageFooter(RW),
  ])));

  R.push(report('rptSalesByMonth', 'Monthly sales and margin, by year, with a chart', reportDoc(query('qrySalesByMonth'), RW, [level('OrderYear', true, true, 'withFirstDetail'), level('OrderMonth')], [
    reportHeader(RW, 'Sales by Month', 'Sales, gross margin and units, valid orders only', [
      rchart('chtMonthly', 0, 2.3, RW, 6.6, { type: 'line', source: 'qrySalesByMonth', axis: 'YearMonth', values: ['Sales', 'GrossMargin'], title: 'Sales and margin per month', format: '$#,##0',
        series: [{ field: 'Sales', name: 'Sales', color: C.steel }, { field: 'GrossMargin', name: 'Gross margin', color: C.orange }] })], 9.2),
    pageHeader(RW, [['Month', 0.3, 4], ['Units', 6, 2.8, 'right'], ['Sales', 9, 3.4, 'right'], ['Gross margin', 12.6, 3.4, 'right'], ['Margin %', 16.2, 2.5, 'right']]),
    band('groupHeader', 1, groupBar(RW, '="Year " & [OrderYear]'), {}, 0),
    band('detail', 0.55, [rBox('txtMonth', '=Format(DateSerial([OrderYear],[OrderMonth],1),"mmmm")', 0.3, 0.02, 5), rBox('txtUnits', 'Units', 6, 0.02, 2.8, { TextAlign: 'right', Format: 'standard', DecimalPlaces: '0' }),
      rBox('txtSales', 'Sales', 9, 0.02, 3.4, R$0), rBox('txtMargin', 'GrossMargin', 12.6, 0.02, 3.4, R$0), rBox('txtPct', '=[GrossMargin]/[Sales]', 16.2, 0.02, 2.5, { Format: 'percent', DecimalPlaces: '1', TextAlign: 'right' })]),
    band('groupFooter', 0.9, [rule('linYear', 0.1, RW), rBox('txtYearLabel', '="Total " & [OrderYear]', 0.3, 0.25, 5, { FontWeight: 'bold', ForeColor: C.navy }),
      rBox('txtYearUnits', '=Sum([Units])', 6, 0.25, 2.8, { TextAlign: 'right', Format: 'standard', DecimalPlaces: '0', FontWeight: 'bold' }), rBox('txtYearSales', '=Sum([Sales])', 9, 0.25, 3.4, { ...R$0, FontWeight: 'bold' }),
      rBox('txtYearMargin', '=Sum([GrossMargin])', 12.6, 0.25, 3.4, { ...R$0, FontWeight: 'bold' }), rBox('txtYearPct', '=Sum([GrossMargin])/Sum([Sales])', 16.2, 0.25, 2.5, { Format: 'percent', DecimalPlaces: '1', TextAlign: 'right', FontWeight: 'bold' })], {}, 0),
    pageFooter(RW),
    band('reportFooter', 1.3, [ctl('rectangle', 'boxGrand', 0, 0.2, RW, 0.9, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
      ctl('label', 'lblGrand', 0.3, 0.35, 5, 0.6, { Caption: 'All years', FontName: FONT, FontSize: 11, FontWeight: 'bold', ForeColor: C.white }),
      rBox('txtGrandSales', '=Sum([Sales])', 9, 0.4, 3.4, { ...R$0, FontWeight: 'bold', ForeColor: C.white }), rBox('txtGrandMargin', '=Sum([GrossMargin])', 12.6, 0.4, 3.4, { ...R$0, FontWeight: 'bold', ForeColor: C.white })]),
  ])));

  R.push(report('rptSalesByTerritory', 'Sales by region and territory, with subtotals and a chart', reportDoc(query('qrySalesByTerritory'), RW,
    [level('Region', true, true, 'withFirstDetail'), level('TerritoryName', true, true, 'wholeGroup'), level('OrderYear')], [
      reportHeader(RW, 'Sales by Territory', 'Valid orders, per region, territory and year', [
        rchart('chtRegions', 0, 2.3, 9.3, 6.4, { type: 'doughnut', source: 'qrySalesByTerritory', axis: 'Region', values: ['Sales'], title: 'Share per region', showLegend: true }),
        rchart('chtTerritories', 9.7, 2.3, 9.3, 6.4, { type: 'barStacked', source: 'qrySalesByTerritory', axis: 'TerritoryName', legend: 'OrderYear', values: ['Sales'], title: 'Territories per year ($ millions)', extra: { AxisUnits: 'millions' } })], 9),
      pageHeader(RW, [['Year', 1.2, 3], ['Units', 8, 3.4, 'right'], ['Sales', 12, 4, 'right']]),
      band('groupHeader', 1.1, groupBar(RW, 'Region', [], 1.1), {}, 0),
      band('groupHeader', 0.7, [rBox('txtTerritory', 'TerritoryName', 0.6, 0.12, 10, { FontWeight: 'bold', ForeColor: C.steel })], {}, 1),
      band('detail', 0.5, [rBox('txtYear', 'OrderYear', 1.2, 0, 3), rBox('txtUnits', 'Units', 8, 0, 3.4, { TextAlign: 'right', Format: 'standard', DecimalPlaces: '0' }), rBox('txtSales', 'Sales', 12, 0, 4, R$0)]),
      band('groupFooter', 0.7, [rBox('txtTerrTotal', '="Total " & [TerritoryName]', 1.2, 0.1, 6, { ForeColor: C.muted, FontItalic: true }), rBox('txtTerrSales', '=Sum([Sales])', 12, 0.1, 4, { ...R$0, FontWeight: 'bold' })], {}, 1),
      band('groupFooter', 1, [rule('linRegion', 0.1, RW, C.steel), rBox('txtRegionTotal', '="Total " & [Region]', 0.3, 0.3, 8, { FontWeight: 'bold', ForeColor: C.navy }),
        rBox('txtRegionUnits', '=Sum([Units])', 8, 0.3, 3.4, { TextAlign: 'right', Format: 'standard', DecimalPlaces: '0', FontWeight: 'bold' }), rBox('txtRegionSales', '=Sum([Sales])', 12, 0.3, 4, { ...R$0, FontWeight: 'bold', ForeColor: C.navy })], {}, 0),
      pageFooter(RW),
      band('reportFooter', 1.3, [ctl('rectangle', 'boxGrand', 0, 0.2, RW, 0.9, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
        ctl('label', 'lblGrand', 0.3, 0.35, 6, 0.6, { Caption: 'All regions', FontName: FONT, FontSize: 11, FontWeight: 'bold', ForeColor: C.white }),
        rBox('txtGrand', '=Sum([Sales])', 12, 0.4, 4, { ...R$0, FontWeight: 'bold', ForeColor: C.white })]),
    ])));

  R.push(report('rptTopProducts', 'The 20 best-selling products, with a chart', reportDoc(query('qryTopProducts'), RW, [level('Sales', false, false, 'no', 'desc')], [
    reportHeader(RW, 'Top Products', 'The 20 products that brought in the most', [
      rchart('chtTop', 0, 2.3, RW, 8, { type: 'barClustered', source: 'qryTopProducts', axis: 'ProductName', values: ['Sales'], title: 'Sales per product', format: '$#,##0', series: [{ field: 'Sales', name: 'Sales', color: C.navy }] })], 10.6),
    pageHeader(RW, [['Product', 0.3, 8], ['Category', 8.6, 3.4], ['Units', 12.2, 2.6, 'right'], ['Sales', 15, 3.7, 'right']]),
    band('detail', 0.55, [rBox('txtProduct', 'ProductName', 0.3, 0.02, 8, { FontWeight: 'bold' }), rBox('txtCategory', 'CategoryName', 8.6, 0.02, 3.4, { ForeColor: C.muted }),
      rBox('txtUnits', 'Units', 12.2, 0.02, 2.6, { TextAlign: 'right', Format: 'standard', DecimalPlaces: '0' }), rBox('txtSales', 'Sales', 15, 0.02, 3.7, R$0)]),
    pageFooter(RW),
  ])));

  R.push(report('rptSalesTeamScorecard', 'Sales representatives against quota, by region', reportDoc(query('qrySalesPersonPerformance'), RW, [level('Region', true, true, 'withFirstDetail'), level('SalesPerson')], [
    reportHeader(RW, 'Sales Team Scorecard', 'Sales over the last 12 months against the yearly quota', [
      rchart('chtQuota', 0, 2.3, RW, 6.6, { type: 'columnClustered', source: 'qrySalesPersonPerformance', axis: 'SalesPerson', values: ['SalesQuota', 'Sales12M'], title: 'Quota and sales', format: '$#,##0',
        series: [{ field: 'SalesQuota', name: 'Quota', color: C.ice }, { field: 'Sales12M', name: 'Sales', color: C.orange }] })], 9.2),
    pageHeader(RW, [['Sales representative', 0.3, 4.6], ['Territory', 5, 3.2], ['Quota', 8.4, 2.8, 'right'], ['Sales', 11.4, 2.8, 'right'], ['Of quota', 14.4, 2, 'right'], ['Commission', 16.6, 2.1, 'right']]),
    band('groupHeader', 1, groupBar(RW, 'Region'), {}, 0),
    band('detail', 0.55, [rBox('txtPerson', 'SalesPerson', 0.3, 0.02, 4.6, { FontWeight: 'bold' }), rBox('txtTerritory', 'TerritoryName', 5, 0.02, 3.2), rBox('txtQuota', 'SalesQuota', 8.4, 0.02, 2.8, R$0),
      rBox('txtSales', 'Sales12M', 11.4, 0.02, 2.8, R$0), rBox('txtPct', 'QuotaPct', 14.4, 0.02, 2, { Format: 'percent', DecimalPlaces: '0', TextAlign: 'right', FontWeight: 'bold',
        FormatConditions: fc({ op: 'greaterEqual', a: '1', fore: C.green }, { op: 'less', a: '0.8', fore: C.red }) }), rBox('txtCommission', 'Commission', 16.6, 0.02, 2.1, R$0)]),
    band('groupFooter', 0.9, [rule('linRegion', 0.1, RW), rBox('txtRegionLabel', '="Total " & [Region]', 0.3, 0.25, 6, { FontWeight: 'bold', ForeColor: C.navy }),
      rBox('txtRegionQuota', '=Sum([SalesQuota])', 8.4, 0.25, 2.8, { ...R$0, FontWeight: 'bold' }), rBox('txtRegionSales', '=Sum([Sales12M])', 11.4, 0.25, 2.8, { ...R$0, FontWeight: 'bold' }),
      rBox('txtRegionPct', '=Sum([Sales12M])/Sum([SalesQuota])', 14.4, 0.25, 2, { Format: 'percent', DecimalPlaces: '0', TextAlign: 'right', FontWeight: 'bold' })], {}, 0),
    pageFooter(RW),
  ])));

  R.push(report('rptOrdersByDate', 'Orders between two dates (asks for them when it opens)', reportDoc(query('qryOrdersByDateRange'), RW, [level('OrderDate'), level('OrderNumber')], [
    reportHeader(RW, 'Orders by Date', 'The orders of the period you typed'),
    pageHeader(RW, [['Date', 0.3, 2.6], ['Order', 3.1, 2.6], ['Customer', 5.9, 6], ['Status', 12.1, 2.8], ['Total due', 15.1, 3.6, 'right']]),
    band('detail', 0.5, [rBox('txtDate', 'OrderDate', 0.3, 0, 2.6, { Format: 'shortDate' }), rBox('txtOrder', 'OrderNumber', 3.1, 0, 2.6, { ForeColor: C.muted }), rBox('txtCustomer', 'CustomerName', 5.9, 0, 6),
      rBox('txtStatus', 'StatusName', 12.1, 0, 2.8), rBox('txtTotal', 'TotalDue', 15.1, 0, 3.6, R$)]),
    pageFooter(RW),
    band('reportFooter', 1.3, [ctl('rectangle', 'boxGrand', 0, 0.2, RW, 0.9, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
      rBox('txtCount', '=Count(*) & " orders"', 0.3, 0.4, 8, { FontWeight: 'bold', ForeColor: C.white }), rBox('txtGrand', '=Sum([TotalDue])', 15.1, 0.4, 3.6, { ...R$, FontWeight: 'bold', ForeColor: C.white })]),
  ])));

  R.push(report('rptProductCatalog', 'Product catalog by category and subcategory (landscape)', reportDoc(query('qryProductList'), LRW,
    [level('CategoryName', true, false, 'withFirstDetail'), level('SubcategoryName', true, false, 'withFirstDetail'), level('ProductName')], [
      reportHeader(LRW, 'Product Catalog', 'Bikes, components, clothing and accessories'),
      pageHeader(LRW, [['Number', 0.6, 3.4], ['Product', 4.2, 8], ['Model', 12.4, 4.4], ['Color', 17, 2.4], ['Size', 19.6, 1.4], ['List price', 21.2, 3, 'right'], ['In stock', 24.4, 2.6, 'right']]),
      band('groupHeader', 1.1, groupBar(LRW, 'CategoryName', [], 1.1), {}, 0),
      band('groupHeader', 0.7, [rBox('txtSub', 'SubcategoryName', 0.6, 0.12, 10, { FontWeight: 'bold', ForeColor: C.steel })], {}, 1),
      band('detail', 0.5, [rBox('txtNumber', 'ProductNumber', 0.6, 0, 3.4, { ForeColor: C.muted }),
        rBox('txtProduct', 'ProductName', 4.2, 0, 8, { FormatConditions: fc({ op: 'expression', a: '[Discontinued]', fore: C.muted, italic: true }) }), rBox('txtModel', 'ModelName', 12.4, 0, 4.4),
        rBox('txtColor', 'Color', 17, 0, 2.4), rBox('txtSize', 'Size', 19.6, 0, 1.4), rBox('txtPrice', 'ListPrice', 21.2, 0, 3, R$),
        rBox('txtStock', 'Stock', 24.4, 0, 2.6, { TextAlign: 'right', FormatConditions: fc({ op: 'expression', a: '[Stock]<[ReorderPoint] And Not [Discontinued]', fore: C.red, bold: true }) })]),
      pageFooter(LRW),
    ])));

  R.push(report('rptInventoryValuation', 'Stock value per location', reportDoc(query('qryInventoryValue'), RW, [level('LocationName', true, true, 'withFirstDetail'), level('ProductName')], [
    reportHeader(RW, 'Inventory Valuation', 'Units on hand at standard cost'),
    pageHeader(RW, [['Number', 0.3, 3], ['Product', 3.5, 6.6], ['Shelf/bin', 10.3, 2], ['Units', 12.5, 1.8, 'right'], ['Unit cost', 14.4, 2, 'right'], ['Value', 16.5, 2.2, 'right']]),
    band('groupHeader', 1, groupBar(RW, 'LocationName'), {}, 0),
    band('detail', 0.5, [rBox('txtNumber', 'ProductNumber', 0.3, 0, 3, { ForeColor: C.muted }), rBox('txtProduct', 'ProductName', 3.5, 0, 6.6), rBox('txtBin', '=[Shelf] & "-" & [Bin]', 10.3, 0, 2),
      rBox('txtQty', 'Quantity', 12.5, 0, 1.8, { TextAlign: 'right' }), rBox('txtCost', 'StandardCost', 14.4, 0, 2, R$), rBox('txtValue', 'StockValue', 16.5, 0, 2.2, R$0)]),
    band('groupFooter', 0.9, [rule('linLoc', 0.1, RW), rBox('txtLocLabel', '="Total " & [LocationName]', 0.3, 0.25, 8, { FontWeight: 'bold', ForeColor: C.navy }),
      rBox('txtLocQty', '=Sum([Quantity])', 12.5, 0.25, 1.8, { TextAlign: 'right', FontWeight: 'bold' }), rBox('txtLocValue', '=Sum([StockValue])', 15, 0.25, 3.7, { ...R$0, FontWeight: 'bold' })], {}, 0),
    pageFooter(RW),
    band('reportFooter', 1.3, [ctl('rectangle', 'boxGrand', 0, 0.2, RW, 0.9, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
      ctl('label', 'lblGrand', 0.3, 0.35, 8, 0.6, { Caption: 'Total stock value', FontName: FONT, FontSize: 11, FontWeight: 'bold', ForeColor: C.white }),
      rBox('txtGrand', '=Sum([StockValue])', 13, 0.4, 5.7, { ...R$0, FontWeight: 'bold', ForeColor: C.white })]),
  ])));

  R.push(report('rptReorderList', 'Products to reorder, with their vendors (landscape)', reportDoc(query('qryReorderList'), LRW, [level('CategoryName', true, false, 'withFirstDetail'), level('ProductName')], [
    reportHeader(LRW, 'Reorder List', 'Active products below their reorder point'),
    pageHeader(LRW, [['Number', 0.6, 3.2], ['Product', 4, 7.4], ['Stock', 11.6, 1.8, 'right'], ['Reorder at', 13.6, 2.2, 'right'], ['Short', 16, 1.8, 'right'], ['Vendor', 18.2, 5], ['Price', 23.4, 2, 'right'], ['Days', 25.6, 1.4, 'right']]),
    band('groupHeader', 1, groupBar(LRW, 'CategoryName'), {}, 0),
    band('detail', 0.5, [rBox('txtNumber', 'ProductNumber', 0.6, 0, 3.2, { ForeColor: C.muted }), rBox('txtProduct', 'ProductName', 4, 0, 7.4), rBox('txtStock', 'Stock', 11.6, 0, 1.8, { TextAlign: 'right', ForeColor: C.red, FontWeight: 'bold' }),
      rBox('txtReorder', 'ReorderPoint', 13.6, 0, 2.2, { TextAlign: 'right' }), rBox('txtShort', 'Shortfall', 16, 0, 1.8, { TextAlign: 'right' }),
      rBox('txtVendor', '=Nz([VendorName],"(made in our plant)")', 18.2, 0, 5), rBox('txtPrice', 'StandardPrice', 23.4, 0, 2, R$), rBox('txtLead', 'AverageLeadTime', 25.6, 0, 1.4, { TextAlign: 'right' })]),
    pageFooter(LRW),
  ])));

  R.push(report('rptWorkOrderScrap', 'Scrapped units by reason, with a Pareto chart', reportDoc(query('qryScrapDetail'), RW, [level('ReasonName', true, true, 'withFirstDetail'), level('StartDate')], [
    reportHeader(RW, 'Scrap by Reason', 'Work orders that scrapped parts', [
      rchart('chtPareto', 0, 2.3, RW, 6.6, { type: 'pareto', source: 'qryScrapByReason', axis: 'ReasonName', values: ['Scrapped'], title: 'Scrapped units per reason' })], 9.2),
    pageHeader(RW, [['WO #', 0.3, 1.8], ['Started', 2.3, 2.6], ['Product', 5.1, 8], ['Built', 13.3, 2.4, 'right'], ['Scrapped', 15.9, 2.8, 'right']]),
    band('groupHeader', 1, groupBar(RW, 'ReasonName'), {}, 0),
    band('detail', 0.5, [rBox('txtWO', 'WorkOrderID', 0.3, 0, 1.8, { ForeColor: C.muted }), rBox('txtStart', 'StartDate', 2.3, 0, 2.6, { Format: 'shortDate' }), rBox('txtProduct', 'ProductName', 5.1, 0, 8),
      rBox('txtQty', 'OrderQty', 13.3, 0, 2.4, { TextAlign: 'right' }), rBox('txtScrap', 'ScrappedQty', 15.9, 0, 2.8, { TextAlign: 'right', ForeColor: C.orange, FontWeight: 'bold' })]),
    band('groupFooter', 0.9, [rule('linReason', 0.1, RW), rBox('txtReasonLabel', '=Count(*) & " work orders"', 0.3, 0.25, 8, { FontItalic: true, ForeColor: C.muted }),
      rBox('txtReasonScrap', '=Sum([ScrappedQty])', 15.9, 0.25, 2.8, { TextAlign: 'right', FontWeight: 'bold', ForeColor: C.navy })], {}, 0),
    pageFooter(RW),
  ])));

  R.push(report('rptPurchaseOrder', 'One purchase order per page', reportDoc(query('qryPurchaseOrderLines'), RW, [level('PurchaseOrderID', true, true, 'wholeGroup'), level('ProductName')], [
    band('groupHeader', 6.6, [
      ctl('rectangle', 'boxBanner', 0, 0, RW, 2.2, { BackColor: C.navy, BackStyle: 'normal', BorderStyle: 'transparent' }),
      ctl('image', 'imgLogo', 0.3, 0.25, 1.7, 1.7, { PictureType: 'shared', Picture: 'summit-logo', SizeMode: 'zoom' }),
      ctl('label', 'lblCompany', 2.3, 0.3, 9, 0.9, { Caption: 'Summit Cycles', FontName: FONT, FontSize: 20, FontWeight: 'bold', ForeColor: C.white }),
      ctl('label', 'lblAddr', 2.3, 1.25, 9, 0.5, { Caption: 'Purchasing · 1 Ridge Road · Bothell, WA 98011', FontName: FONT, FontSize: 8.5, ForeColor: C.ice }),
      rBox('txtPONo', '="PURCHASE ORDER " & Format([PurchaseOrderID],"00000")', RW - 9.5, 0.6, 9.1, { TextAlign: 'right', FontSize: 14, FontWeight: 'bold', ForeColor: C.orange }),
      rLabel('lblVendor', 0.3, 2.6, 4, 'VENDOR'), rBox('txtVendor', 'VendorName', 0.3, 3.1, 9, { FontSize: 11.5, FontWeight: 'bold' }), rBox('txtVendorCity', 'City', 0.3, 3.65, 9),
      rBox('txtVendorAccount', '="Account " & [AccountNumber]', 0.3, 4.15, 9, { ForeColor: C.muted }),
      ...[['Ordered', '=Format([OrderDate],"mmmm d, yyyy")'], ['Status', 'Status'], ['Buyer', 'Buyer'], ['Ship via', 'ShipMethodName']].flatMap(([c, src], i) => [
        rLabel(`lblInfo${i}`, 11, 2.6 + i * 0.6, 3, c), rBox(`txtInfo${i}`, src, 14, 2.6 + i * 0.6, 4.7, { TextAlign: 'right' })]),
      rLabel('hNumber', 0.3, 5.7, 3, 'Number'), rLabel('hItem', 3.4, 5.7, 6.4, 'Item'), rLabel('hDue', 10, 5.7, 2.4, 'Due'), rLabel('hQty', 12.6, 5.7, 1.6, 'Qty', { TextAlign: 'right' }),
      rLabel('hPrice', 14.4, 5.7, 2, 'Unit price', { TextAlign: 'right' }), rLabel('hTotal', 16.5, 5.7, 2.2, 'Amount', { TextAlign: 'right' }), rule('linHead', 6.3, RW, C.orange),
    ], { ForceNewPage: 'before' }, 0),
    band('detail', 0.55, [rBox('txtNumber', 'ProductNumber', 0.3, 0.02, 3, { ForeColor: C.muted }), rBox('txtProduct', 'ProductName', 3.4, 0.02, 6.4), rBox('txtDue', 'DueDate', 10, 0.02, 2.4, { Format: 'shortDate' }),
      rBox('txtQty', 'OrderQty', 12.6, 0.02, 1.6, { TextAlign: 'right' }), rBox('txtPrice', 'UnitPrice', 14.4, 0.02, 2, R$), rBox('txtTotal', 'LineTotal', 16.5, 0.02, 2.2, R$)]),
    band('groupFooter', 2.4, [rule('linSum', 0.15, RW), rLabel('lblFreight', 11.6, 0.35, 3.6, 'Freight', { TextAlign: 'right', ForeColor: C.muted }), rBox('txtFreight', 'Freight', 15.4, 0.35, 3.3, R$),
      ctl('rectangle', 'boxTotal', 11.2, 1.1, 7.8, 0.9, { BackColor: C.ice, BackStyle: 'normal', BorderStyle: 'transparent' }),
      rLabel('lblTotal', 11.6, 1.3, 3.6, 'TOTAL', { TextAlign: 'right', FontSize: 10, ForeColor: C.navy }),
      rBox('txtSum', '=Sum([LineTotal])+[Freight]', 15.4, 1.25, 3.3, { ...R$, FontSize: 12, FontWeight: 'bold', ForeColor: C.navy })], {}, 0),
    pageFooter(RW),
  ])));

  R.push(report('rptVendorDirectory', 'Vendors with the products they sell us (subreport)', reportDoc(table('Vendors'), RW, [level('VendorName')], [
    reportHeader(RW, 'Vendor Directory', 'Our suppliers and what they sell us'),
    band('detail', 2.2, [ctl('rectangle', 'boxVendor', 0, 0.15, RW, 0.75, { BackColor: C.ice, BackStyle: 'normal', BorderStyle: 'transparent' }),
      rBox('txtVendor', 'VendorName', 0.3, 0.25, 7.6, { FontSize: 11, FontWeight: 'bold', ForeColor: C.navy }),
      rBox('txtWhere', '=[City] & " (" & [CountryCode] & ")"', 8, 0.28, 4.4, { ForeColor: C.steel }),
      rBox('txtRating', '="Credit rating " & [CreditRating] & IIf([Preferred],"  ·  preferred","")', 12.5, 0.28, 6.2, { TextAlign: 'right', ForeColor: C.steel }),
      ctl('subform', 'srpProducts', 1, 1.05, 17, 1, { SourceObject: 'srptVendorProducts', LinkMasterFields: 'VendorID', LinkChildFields: 'VendorID', CanGrow: true, BorderStyle: 'transparent' }),
    ], { CanGrow: true, KeepTogether: true }),
    pageFooter(RW),
  ])));

  R.push(report('rptEmployeeDirectory', 'Staff by department, with managers', reportDoc(query('qryEmployeeDirectory'), RW, [level('DepartmentName', true, false, 'withFirstDetail'), level('FullName')], [
    reportHeader(RW, 'Staff Directory', 'Everyone at Summit Cycles, by department'),
    pageHeader(RW, [['Name', 0.3, 4.4], ['Job title', 4.9, 5.4], ['Manager', 10.5, 3.6], ['Phone', 14.3, 4.4]]),
    band('groupHeader', 1, groupBar(RW, 'DepartmentName', [rBox('txtGroupName', 'GroupName', RW - 8.3, 0.3, 8, { TextAlign: 'right', ForeColor: C.steel, FontSize: 8.5 })]), {}, 0),
    band('detail', 0.85, [rBox('txtName', 'FullName', 0.3, 0.02, 4.4, { FontWeight: 'bold', FormatConditions: fc({ op: 'expression', a: 'Not [Active]', fore: C.muted, italic: true }) }),
      rBox('txtJob', 'JobTitle', 4.9, 0.02, 5.4), rBox('txtManager', 'Manager', 10.5, 0.02, 3.6, { ForeColor: C.muted }), rBox('txtPhone', 'Phone', 14.3, 0.02, 4.4),
      rBox('txtEmail', 'Email', 4.9, 0.42, 9, { ForeColor: C.steel, FontSize: 8 })]),
    pageFooter(RW),
  ])));

  R.push(report('rptCustomerLabels', 'Mailing labels for every store, three across', reportDoc(query('qryStoreMailing'), RW, [level('StoreName')], [
    band('detail', 3.6, [ctl('rectangle', 'boxLabel', 0.05, 0.1, 6, 3.3, { BackStyle: 'transparent', BorderStyle: 'dashed', BorderColor: C.line }),
      rBox('txtStore', 'StoreName', 0.3, 0.35, 5.6, { FontWeight: 'bold', FontSize: 10 }), rBox('txtContact', '="Attn: " & [FirstName] & " " & [LastName]', 0.3, 0.95, 5.6),
      rBox('txtAddress', 'AddressLine', 0.3, 1.45, 5.6), rBox('txtCity', '=[City] & ", " & [StateProvince] & " " & [PostalCode]', 0.3, 1.95, 5.6),
      rBox('txtCountry', '=UCase([CountryName])', 0.3, 2.45, 5.6, { FontWeight: 'bold' })], { KeepTogether: true }),
  ], { columns: { count: 3, spacing: cm(0.4), across: true } })));
  return R;
}

// --- Navigation Pane: a custom category with one group per business area ---
export const NAV_GROUPS = [
  ['Start here', ['form:frmMainMenu', 'form:frmDashboard', 'form:frmWorkspace', 'form:frmReportCenter', 'form:frmAbout', 'macro:mcrNavigation', 'macro:mcrReports']],
  ['Sales', ['table:Customers', 'table:SalesOrders', 'table:SalesOrderDetails', 'table:SalesPeople', 'table:Territories', 'table:Countries', 'table:ShipMethods', 'table:SpecialOffers', 'table:OrderStatuses',
    'query:qrySalesLines', 'query:qryOrderList', 'query:qryOpenOrders', 'query:qryOrdersByDateRange', 'query:qrySalesByMonth', 'query:qrySalesByTerritory', 'query:qrySalesByCategory',
    'query:qryTopProducts', 'query:qryTopCustomers', 'query:qrySalesPerson12M', 'query:qrySalesPersonPerformance', 'query:qryCustomerList', 'query:qryCustomerPick', 'query:qryCustomerYearSales',
    'query:qryCustomerActivity', 'query:qryDormantStores', 'query:qryCustomersWithoutOrders', 'query:qryInvoiceLines', 'query:qryOrderLinesEdit', 'query:qryStoreMailing',
    'query:qrySalesCrosstab', 'query:qryTerritoryMonthCrosstab', 'query:qryDeleteOldCancelledOrders', 'query:qryArchiveFirstYear',
    'form:frmSalesOrders', 'form:sfrOrderLines', 'form:frmOrderList', 'form:frmOrderSearch', 'form:frmCustomers', 'form:sfrCustomerOrders', 'form:frmCustomerList', 'form:frmSalesTeam',
    'form:frmTerritories', 'form:sfrTerritoryTeam', 'report:rptInvoice', 'report:rptSalesByMonth', 'report:rptSalesByTerritory', 'report:rptTopProducts', 'report:rptSalesTeamScorecard',
    'report:rptOrdersByDate', 'report:rptCustomerLabels', 'macro:mcrOrders', 'macro:mcrCustomers', 'module:SalesTools']],
  ['Production', ['table:Products', 'table:ProductCategories', 'table:ProductSubcategories', 'table:ProductModels', 'table:ListPriceHistory', 'table:ProductInventory', 'table:Locations',
    'table:BillOfMaterials', 'table:WorkOrders', 'table:ScrapReasons', 'table:Shifts', 'table:ProductReviews',
    'query:qryProductCatalog', 'query:qryStockOnHand', 'query:qryProductList', 'query:qryReorderList', 'query:qryInventoryValue', 'query:qryWorkOrderList', 'query:qryScrapDetail',
    'query:qryScrapByReason', 'query:qryProductionByMonth', 'query:qryBillOfMaterials', 'query:qryReviewSummary', 'query:qryRaiseAccessoryPrices', 'query:qryLogAccessoryPrices',
    'form:frmProducts', 'form:sfrProductInventory', 'form:sfrStockTotal', 'form:sfrProductVendors', 'form:sfrBillOfMaterials', 'form:sfrPriceHistory', 'form:sfrProductReviews',
    'form:frmProductList', 'form:frmWorkOrders', 'report:rptProductCatalog', 'report:rptInventoryValuation', 'report:rptReorderList', 'report:rptWorkOrderScrap', 'module:ListTools']],
  ['Purchasing', ['table:Vendors', 'table:ProductVendors', 'table:PurchaseOrders', 'table:PurchaseOrderDetails', 'query:qryProductSuppliers', 'query:qryVendorPerformance',
    'query:qryVendorProducts', 'query:qryPurchaseOrderLines', 'query:qryPOLinesEdit', 'form:frmVendors', 'form:sfrVendorProducts', 'form:sfrVendorOrders', 'form:sfrVendorStats',
    'form:frmPurchaseOrders', 'form:sfrPOLines', 'report:rptPurchaseOrder', 'report:rptVendorDirectory', 'report:srptVendorProducts', 'module:PurchasingTools']],
  ['People', ['table:Employees', 'table:Departments', 'table:PayHistory', 'query:qryEmployeeDirectory', 'query:qryLastPayChange', 'query:qryCurrentPay', 'query:qryHeadcount',
    'form:frmEmployees', 'form:sfrPayHistory', 'form:sfrStaffList', 'form:frmDepartments', 'report:rptEmployeeDirectory', 'module:PeopleTools']],
  ['Key figures', ['query:qryKpiSales', 'query:qryKpiOrders', 'query:qryKpiStock', 'query:qryKpiWork', 'query:qryDashboard', 'query:qryAllContacts']],
];
