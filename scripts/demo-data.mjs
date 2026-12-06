// Tables, relations and generated rows of the Summit Cycles demo base (scripts/demo-base.mjs builds the rest).
// Deterministic: the same script always yields the same rows.

// --- Random, dates ---
let seed = 20261205;
const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const rnd = (n) => Math.floor(rand() * n);
const pick = (a) => a[rnd(a.length)];
const between = (lo, hi) => lo + rnd(hi - lo + 1);
const chance = (p) => rand() < p;
const round2 = (x) => Math.round(x * 100) / 100;
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
// The story is written for 2026-12-05 (last orders on 11-30). Every date moves by the days between that and the day the base
// is built, so what compares with Date() (late work orders, overdue orders) looks current on that day. DEMO_TODAY=YYYY-MM-DD
// builds as of another day (the same file every time).
const SHIFT = Math.floor((process.env.DEMO_TODAY ? Date.parse(process.env.DEMO_TODAY) : Date.now()) / DAY) * DAY - Date.UTC(2026, 11, 5);
const utc = (y, m, d) => Date.UTC(y, m - 1, d) + SHIFT;
const FIRST = utc(2024, 1, 1), LAST = utc(2026, 11, 30), TODAY = utc(2026, 12, 5);
/** Dates the queries and captions use, as of the build day. */
export const DATES = { last12: iso(TODAY - 365 * DAY), last6: iso(TODAY - 182 * DAY), oldCutoff: iso(TODAY - 730 * DAY), firstYearEnd: iso(FIRST + 365 * DAY),
  years: Array.from({ length: new Date(LAST).getUTCFullYear() - new Date(FIRST).getUTCFullYear() + 1 }, (_, i) => new Date(FIRST).getUTCFullYear() + i) };

// --- Field helpers ---
const auto = (name) => ({ name, type: 'autoNumber', primaryKey: true });
const text = (name, size = 50, more = {}) => ({ name, type: 'shortText', size, ...more });
const long = (name, more = {}) => ({ name, type: 'number', numberSize: 'longInteger', ...more });
const int = (name, more = {}) => ({ name, type: 'number', numberSize: 'integer', ...more });
const dbl = (name, more = {}) => ({ name, type: 'number', numberSize: 'double', ...more });
const money = (name, more = {}) => ({ name, type: 'currency', ...more });
const date = (name, more = {}) => ({ name, type: 'dateTime', format: 'shortDate', ...more });
const yes = (name, more = {}) => ({ name, type: 'yesNo', ...more });
const memo = (name, more = {}) => ({ name, type: 'longText', ...more });
const fk = (name, more = {}) => long(name, { indexed: 'yesDuplicates', ...more });

// --- Tables (four areas, as in a bike maker's ERP) ---
export const TABLES = [
  // Human resources
  { name: 'Departments', description: 'Company departments and their group', fields: [auto('DepartmentID'), text('DepartmentName', 50, { required: true, indexed: 'yesNoDuplicates' }), text('GroupName', 50)] },
  { name: 'Employees', description: 'Staff; ManagerID is the EmployeeID of their manager', fields: [auto('EmployeeID'), text('NationalIDNumber', 15, { indexed: 'yesNoDuplicates' }),
    text('FirstName', 40, { required: true }), text('LastName', 40, { required: true }), text('JobTitle', 60), fk('DepartmentID', { required: true }), fk('ManagerID'),
    date('BirthDate'), date('HireDate', { required: true }), text('Gender', 1, { validationRule: 'In ("M","F")', validationText: 'Gender is M or F.' }),
    text('MaritalStatus', 1, { validationRule: 'In ("M","S")', validationText: 'Marital status is M (married) or S (single).' }),
    text('Email', 80), text('Phone', 25), yes('Salaried'), int('VacationHours', { defaultValue: '0', validationRule: '>=0' }), int('SickLeaveHours', { defaultValue: '0', validationRule: '>=0' }),
    yes('Active', { defaultValue: 'True' })] },
  { name: 'PayHistory', description: 'Every pay rate change of every employee', fields: [auto('PayHistoryID'), fk('EmployeeID', { required: true }), date('RateChangeDate', { required: true }),
    money('Rate', { required: true, validationRule: '>0', validationText: 'The hourly rate must be positive.' }), text('PayFrequency', 12)] },
  { name: 'Shifts', description: 'Production shifts', fields: [auto('ShiftID'), text('ShiftName', 20, { required: true }), { name: 'StartTime', type: 'dateTime', format: 'shortTime' }, { name: 'EndTime', type: 'dateTime', format: 'shortTime' }] },

  // Sales
  { name: 'Countries', description: 'Countries we sell in', fields: [text('CountryCode', 2, { primaryKey: true }), text('CountryName', 50, { required: true }), text('Currency', 3)] },
  { name: 'Territories', description: 'Sales territories and their region', fields: [auto('TerritoryID'), text('TerritoryName', 50, { required: true, indexed: 'yesNoDuplicates' }), text('CountryCode', 2, { required: true, indexed: 'yesDuplicates' }), text('Region', 30)] },
  { name: 'SalesPeople', description: 'Sales representatives: quota and commission', fields: [long('EmployeeID', { primaryKey: true }), fk('TerritoryID'),
    money('SalesQuota'), money('Bonus', { defaultValue: '0' }), dbl('CommissionPct', { format: 'percent', decimalPlaces: 1, validationRule: 'Between 0 And 0.2', validationText: 'Commission is between 0 % and 20 %.' })] },
  { name: 'Customers', description: 'Stores (resellers) and individual buyers', fields: [auto('CustomerID'), text('AccountNumber', 10, { indexed: 'yesNoDuplicates' }),
    text('CustomerType', 10, { required: true, defaultValue: '"Individual"', validationRule: 'In ("Store","Individual")', validationText: 'A customer is a Store or an Individual.' }),
    text('StoreName', 80), text('FirstName', 40), text('LastName', 40), text('Email', 80), text('Phone', 25),
    text('AddressLine', 80), text('City', 40), text('StateProvince', 40), text('PostalCode', 15), text('CountryCode', 2, { indexed: 'yesDuplicates' }),
    fk('TerritoryID'), fk('SalesPersonID'), money('CreditLimit', { defaultValue: '0' }), date('CustomerSince')] },
  { name: 'ShipMethods', description: 'Carriers and their pricing', fields: [auto('ShipMethodID'), text('ShipMethodName', 50, { required: true }), money('ShipBase'), money('ShipRate')] },
  { name: 'SpecialOffers', description: 'Discounts and promotions', fields: [auto('SpecialOfferID'), text('Description', 80, { required: true }),
    dbl('DiscountPct', { format: 'percent', decimalPlaces: 0, validationRule: 'Between 0 And 1' }), text('OfferType', 30), text('Category', 20), date('StartDate'), date('EndDate'), int('MinQty', { defaultValue: '0' }), int('MaxQty')] },
  { name: 'OrderStatuses', description: 'Life cycle of a sales order', fields: [{ name: 'StatusID', type: 'number', numberSize: 'byte', primaryKey: true }, text('StatusName', 20, { required: true })] },
  { name: 'SalesOrders', description: 'Sales order headers', fields: [auto('SalesOrderID'), text('OrderNumber', 12, { indexed: 'yesNoDuplicates' }),
    date('OrderDate', { required: true }), date('DueDate'), date('ShipDate'), { name: 'StatusID', type: 'number', numberSize: 'byte', required: true, defaultValue: '1' },
    yes('OnlineOrder'), fk('CustomerID', { required: true }), fk('SalesPersonID'), fk('TerritoryID'), fk('ShipMethodID'), text('PurchaseOrderNumber', 25),
    money('SubTotal', { defaultValue: '0' }), money('TaxAmt', { defaultValue: '0' }), money('Freight', { defaultValue: '0' }), memo('Comment')] },
  { name: 'SalesOrderDetails', description: 'Sales order lines', fields: [auto('SalesOrderDetailID'), fk('SalesOrderID', { required: true }), fk('ProductID', { required: true }),
    int('OrderQty', { required: true, defaultValue: '1', validationRule: '>0', validationText: 'Quantity must be at least 1.' }), money('UnitPrice', { required: true }),
    dbl('UnitPriceDiscount', { format: 'percent', decimalPlaces: 0, defaultValue: '0', validationRule: 'Between 0 And 1' }), fk('SpecialOfferID', { defaultValue: '1' }), text('CarrierTrackingNumber', 25),
    money('LineTotal', { calculated: '[OrderQty]*[UnitPrice]*(1-[UnitPriceDiscount])', description: 'Calculated field, as AdventureWorks stores it' })] },

  // Production
  { name: 'ProductCategories', description: 'Top-level product families', fields: [auto('CategoryID'), text('CategoryName', 50, { required: true, indexed: 'yesNoDuplicates' })] },
  { name: 'ProductSubcategories', description: 'Product subcategories', fields: [auto('SubcategoryID'), fk('CategoryID', { required: true }), text('SubcategoryName', 50, { required: true, indexed: 'yesNoDuplicates' })] },
  { name: 'ProductModels', description: 'Product models: one model, many sizes and colors', fields: [auto('ProductModelID'), text('ModelName', 50, { required: true, indexed: 'yesNoDuplicates' }), memo('Description')] },
  { name: 'Products', description: 'Everything we make or buy', fields: [auto('ProductID'), text('ProductNumber', 25, { required: true, indexed: 'yesNoDuplicates' }), text('ProductName', 80, { required: true }),
    fk('SubcategoryID'), fk('ProductModelID'), text('Color', 15), text('Size', 5), dbl('Weight', { decimalPlaces: 2 }),
    money('StandardCost', { validationRule: '>=0' }), money('ListPrice', { validationRule: '>=0', validationText: 'The list price cannot be negative.' }),
    yes('MakeFlag'), yes('FinishedGoods'), int('SafetyStockLevel'), int('ReorderPoint'), int('DaysToManufacture', { defaultValue: '0' }),
    text('ProductLine', 1), text('Class', 1), text('Style', 1), date('SellStartDate'), date('SellEndDate'), yes('Discontinued')] },
  { name: 'ListPriceHistory', description: 'List price over time', fields: [auto('ListPriceHistoryID'), fk('ProductID', { required: true }), date('StartDate', { required: true }), date('EndDate'), money('ListPrice', { required: true })] },
  { name: 'Locations', description: 'Plant work centers and storage', fields: [auto('LocationID'), text('LocationName', 50, { required: true }), money('CostRate'), dbl('Availability', { decimalPlaces: 0 })] },
  { name: 'ProductInventory', description: 'Stock per product and location', fields: [auto('InventoryID'), fk('ProductID', { required: true }), fk('LocationID', { required: true }),
    text('Shelf', 10), int('Bin'), int('Quantity', { defaultValue: '0' })] },
  { name: 'BillOfMaterials', description: 'Which components make an assembly', fields: [auto('BOMID'), fk('AssemblyID', { required: true }), fk('ComponentID', { required: true }),
    dbl('PerAssemblyQty', { decimalPlaces: 2, defaultValue: '1', validationRule: '>0' }), { name: 'BOMLevel', type: 'number', numberSize: 'byte' }] },
  { name: 'ScrapReasons', description: 'Why parts were scrapped', fields: [auto('ScrapReasonID'), text('ReasonName', 50, { required: true })] },
  { name: 'WorkOrders', description: 'Manufacturing work orders', fields: [auto('WorkOrderID'), fk('ProductID', { required: true }), int('OrderQty', { required: true, validationRule: '>0' }),
    int('ScrappedQty', { defaultValue: '0', validationRule: '>=0' }), date('StartDate', { required: true }), date('EndDate'), date('DueDate'), fk('ScrapReasonID'), fk('ShiftID'), fk('LocationID')] },
  { name: 'ProductReviews', description: 'What riders say about our products', fields: [auto('ProductReviewID'), fk('ProductID', { required: true }), text('ReviewerName', 50),
    date('ReviewDate'), text('Email', 80), { name: 'Rating', type: 'number', numberSize: 'byte', validationRule: 'Between 1 And 5', validationText: 'Rating is 1 to 5 stars.' }, memo('Comments')] },

  // Purchasing
  { name: 'Vendors', description: 'Suppliers of components and accessories', fields: [auto('VendorID'), text('AccountNumber', 15, { indexed: 'yesNoDuplicates' }), text('VendorName', 80, { required: true }),
    { name: 'CreditRating', type: 'number', numberSize: 'byte', validationRule: 'Between 1 And 5', validationText: '1 = superior … 5 = below average.' }, yes('Preferred'), yes('Active', { defaultValue: 'True' }),
    { name: 'Website', type: 'hyperlink' }, text('City', 40), text('CountryCode', 2)] },
  { name: 'ProductVendors', description: 'Who sells us which product, at what terms', fields: [auto('ProductVendorID'), fk('ProductID', { required: true }), fk('VendorID', { required: true }),
    int('AverageLeadTime'), money('StandardPrice'), money('LastReceiptCost'), int('MinOrderQty'), int('MaxOrderQty')] },
  { name: 'PurchaseOrders', description: 'Purchase order headers', fields: [auto('PurchaseOrderID'), fk('VendorID', { required: true }), fk('EmployeeID'), fk('ShipMethodID'),
    date('OrderDate', { required: true }), date('ShipDate'), text('Status', 10, { defaultValue: '"Pending"', validationRule: 'In ("Pending","Approved","Rejected","Complete")', validationText: 'Status is Pending, Approved, Rejected or Complete.' }),
    money('Freight', { defaultValue: '0' })] },
  { name: 'PurchaseOrderDetails', description: 'Purchase order lines', fields: [auto('PurchaseOrderDetailID'), fk('PurchaseOrderID', { required: true }), fk('ProductID', { required: true }),
    date('DueDate'), int('OrderQty', { required: true, validationRule: '>0' }), money('UnitPrice'), dbl('ReceivedQty', { decimalPlaces: 0, defaultValue: '0' }), dbl('RejectedQty', { decimalPlaces: 0, defaultValue: '0' })] },
];

const rel = (parentTable, parentField, childTable, childField = parentField, more = {}) => ({ op: 'relation.create', parentTable, parentFields: [parentField], childTable, childFields: [childField], ...more });
export const RELATIONS = [
  rel('Departments', 'DepartmentID', 'Employees'),
  rel('Employees', 'EmployeeID', 'PayHistory', 'EmployeeID', { cascadeDelete: true }),
  rel('Employees', 'EmployeeID', 'SalesPeople'),
  rel('Countries', 'CountryCode', 'Territories', 'CountryCode', { cascadeUpdate: true }),
  rel('Territories', 'TerritoryID', 'SalesPeople'),
  rel('Territories', 'TerritoryID', 'Customers'),
  rel('SalesPeople', 'EmployeeID', 'Customers', 'SalesPersonID'),
  rel('Customers', 'CustomerID', 'SalesOrders'),
  rel('SalesPeople', 'EmployeeID', 'SalesOrders', 'SalesPersonID'),
  rel('Territories', 'TerritoryID', 'SalesOrders'),
  rel('ShipMethods', 'ShipMethodID', 'SalesOrders'),
  rel('OrderStatuses', 'StatusID', 'SalesOrders'),
  rel('SalesOrders', 'SalesOrderID', 'SalesOrderDetails', 'SalesOrderID', { cascadeDelete: true }),
  rel('Products', 'ProductID', 'SalesOrderDetails'),
  rel('SpecialOffers', 'SpecialOfferID', 'SalesOrderDetails'),
  rel('ProductCategories', 'CategoryID', 'ProductSubcategories'),
  rel('ProductSubcategories', 'SubcategoryID', 'Products'),
  rel('ProductModels', 'ProductModelID', 'Products'),
  rel('Products', 'ProductID', 'ListPriceHistory', 'ProductID', { cascadeDelete: true }),
  rel('Products', 'ProductID', 'ProductInventory', 'ProductID', { cascadeDelete: true }),
  rel('Locations', 'LocationID', 'ProductInventory'),
  rel('Products', 'ProductID', 'BillOfMaterials', 'AssemblyID', { name: 'ProductsAssembly' }),
  rel('Products', 'ProductID', 'BillOfMaterials', 'ComponentID', { name: 'ProductsComponent' }),
  rel('Products', 'ProductID', 'WorkOrders'),
  rel('ScrapReasons', 'ScrapReasonID', 'WorkOrders'),
  rel('Shifts', 'ShiftID', 'WorkOrders'),
  rel('Locations', 'LocationID', 'WorkOrders'),
  rel('Products', 'ProductID', 'ProductReviews', 'ProductID', { cascadeDelete: true }),
  rel('Products', 'ProductID', 'ProductVendors'),
  rel('Vendors', 'VendorID', 'ProductVendors'),
  rel('Vendors', 'VendorID', 'PurchaseOrders'),
  rel('Employees', 'EmployeeID', 'PurchaseOrders'),
  rel('ShipMethods', 'ShipMethodID', 'PurchaseOrders'),
  rel('PurchaseOrders', 'PurchaseOrderID', 'PurchaseOrderDetails', 'PurchaseOrderID', { cascadeDelete: true }),
  rel('Products', 'ProductID', 'PurchaseOrderDetails'),
];

// --- Reference data ---
const FIRSTS = ['James', 'Mary', 'Robert', 'Patricia', 'John', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth', 'William', 'Barbara', 'Richard', 'Susan', 'Joseph', 'Jessica',
  'Thomas', 'Sarah', 'Carlos', 'Karen', 'Daniel', 'Lisa', 'Matthew', 'Nancy', 'Anthony', 'Sandra', 'Mark', 'Ashley', 'Paul', 'Emily', 'Steven', 'Donna', 'Andrew', 'Michelle',
  'Kenji', 'Aiko', 'Lucas', 'Emma', 'Noah', 'Olivia', 'Liam', 'Chloe', 'Mateo', 'Sofia', 'Hugo', 'Léa', 'Felix', 'Hannah', 'Oliver', 'Amelia', 'Jack', 'Isla', 'Ethan', 'Mia',
  'Arjun', 'Priya', 'Wei', 'Mei', 'Omar', 'Fatima', 'Lars', 'Ingrid', 'Diego', 'Lucía', 'Pierre', 'Camille', 'Jonas', 'Lena', 'Ryan', 'Grace'];
const LASTS = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Taylor',
  'Thomas', 'Moore', 'Jackson', 'Martin', 'Lee', 'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Nguyen',
  'Hill', 'Green', 'Adams', 'Baker', 'Nelson', 'Carter', 'Mitchell', 'Roberts', 'Turner', 'Phillips', 'Campbell', 'Parker', 'Evans', 'Edwards', 'Collins', 'Stewart', 'Morris',
  'Tanaka', 'Sato', 'Müller', 'Schmidt', 'Dubois', 'Bernard', 'Rossi', 'Kowalski', 'Novak', 'Patel', 'Chen', 'Wang', 'Kim', 'Park', 'Singh', 'Olsen', 'Fischer', 'Weber'];

export const countries = [['US', 'United States', 'USD'], ['CA', 'Canada', 'CAD'], ['FR', 'France', 'EUR'], ['DE', 'Germany', 'EUR'], ['GB', 'United Kingdom', 'GBP'], ['AU', 'Australia', 'AUD']];
// [name, country, region, cities: [city, state, postal prefix]]
const TERRITORIES = [
  ['Northwest', 'US', 'North America', [['Seattle', 'Washington', '981'], ['Portland', 'Oregon', '972'], ['Boise', 'Idaho', '837'], ['Spokane', 'Washington', '992']]],
  ['Northeast', 'US', 'North America', [['Boston', 'Massachusetts', '021'], ['New York', 'New York', '100'], ['Burlington', 'Vermont', '054'], ['Portland', 'Maine', '041']]],
  ['Central', 'US', 'North America', [['Chicago', 'Illinois', '606'], ['Denver', 'Colorado', '802'], ['Minneapolis', 'Minnesota', '554'], ['Kansas City', 'Missouri', '641']]],
  ['Southwest', 'US', 'North America', [['Los Angeles', 'California', '900'], ['San Diego', 'California', '921'], ['Phoenix', 'Arizona', '850'], ['Santa Fe', 'New Mexico', '875']]],
  ['Southeast', 'US', 'North America', [['Atlanta', 'Georgia', '303'], ['Miami', 'Florida', '331'], ['Nashville', 'Tennessee', '372'], ['Charlotte', 'North Carolina', '282']]],
  ['Canada', 'CA', 'North America', [['Vancouver', 'British Columbia', 'V6B'], ['Toronto', 'Ontario', 'M5V'], ['Montreal', 'Quebec', 'H2X'], ['Calgary', 'Alberta', 'T2P']]],
  ['France', 'FR', 'Europe', [['Paris', 'Île-de-France', '750'], ['Lyon', 'Auvergne-Rhône-Alpes', '690'], ['Annecy', 'Auvergne-Rhône-Alpes', '740'], ['Bordeaux', 'Nouvelle-Aquitaine', '330']]],
  ['Germany', 'DE', 'Europe', [['Munich', 'Bavaria', '803'], ['Berlin', 'Berlin', '101'], ['Hamburg', 'Hamburg', '203'], ['Freiburg', 'Baden-Württemberg', '791']]],
  ['United Kingdom', 'GB', 'Europe', [['London', 'England', 'EC1'], ['Bristol', 'England', 'BS1'], ['Manchester', 'England', 'M1 '], ['Edinburgh', 'Scotland', 'EH1']]],
  ['Australia', 'AU', 'Pacific', [['Melbourne', 'Victoria', '300'], ['Sydney', 'New South Wales', '200'], ['Brisbane', 'Queensland', '400'], ['Perth', 'Western Australia', '600']]],
];
const STREETS = ['Main St', 'Oak Ave', 'Pine St', 'Maple Dr', 'Cedar Ln', 'Lake Rd', 'Hill St', 'River Rd', 'Park Ave', 'Station Rd', 'Mill Ln', 'Bridge St', 'Valley Way', 'Summit Blvd'];

const DEPARTMENTS = [['Executive', 'Executive General and Administration'], ['Sales', 'Sales and Marketing'], ['Marketing', 'Sales and Marketing'],
  ['Engineering', 'Research and Development'], ['Tool Design', 'Research and Development'], ['Production', 'Manufacturing'], ['Production Control', 'Manufacturing'],
  ['Quality Assurance', 'Quality Assurance'], ['Purchasing', 'Inventory Management'], ['Shipping and Receiving', 'Inventory Management'],
  ['Finance', 'Executive General and Administration'], ['Human Resources', 'Executive General and Administration'], ['Information Services', 'Executive General and Administration'],
  ['Facilities and Maintenance', 'Executive General and Administration']];

// [subcategory, category, code, make?] ; categories 1 Bikes, 2 Components, 3 Clothing, 4 Accessories
const CATEGORIES = ['Bikes', 'Components', 'Clothing', 'Accessories'];
const SUBCATS = [
  ['Mountain Bikes', 1], ['Road Bikes', 1], ['Touring Bikes', 1], ['Electric Bikes', 1],
  ['Handlebars', 2], ['Bottom Brackets', 2], ['Brakes', 2], ['Chains', 2], ['Cranksets', 2], ['Derailleurs', 2], ['Forks', 2], ['Headsets', 2],
  ['Mountain Frames', 2], ['Road Frames', 2], ['Touring Frames', 2], ['Pedals', 2], ['Saddles', 2], ['Wheels', 2],
  ['Bib-Shorts', 3], ['Caps', 3], ['Gloves', 3], ['Jerseys', 3], ['Shorts', 3], ['Socks', 3], ['Tights', 3], ['Vests', 3],
  ['Bike Racks', 4], ['Bike Stands', 4], ['Bottles and Cages', 4], ['Cleaners', 4], ['Fenders', 4], ['Helmets', 4], ['Hydration Packs', 4], ['Lights', 4],
  ['Locks', 4], ['Panniers', 4], ['Pumps', 4], ['Tires and Tubes', 4],
];
const sub = (name) => SUBCATS.findIndex(([n]) => n === name) + 1;
// [model, subcategory, code, list price, colors, sizes, line, class, style, description]
const BIKE_SIZES = { M: ['38', '40', '42', '44', '46', '48'], R: ['44', '48', '52', '56', '58', '60', '62'], T: ['46', '50', '54', '58', '60', '62'] };
const CLOTH = ['S', 'M', 'L', 'XL'];
const MODELS = [
  ['Summit Ridge 100', 'Mountain Bikes', 'M100', 3399.99, ['Black', 'Silver'], BIKE_SIZES.M, 'M', 'H', 'U', 'Top-of-the-line competition mountain bike with full suspension and a carbon frame.'],
  ['Summit Ridge 300', 'Mountain Bikes', 'M300', 2294.99, ['Black', 'Silver'], BIKE_SIZES.M, 'M', 'H', 'U', 'Trail bike with long-travel suspension for technical descents.'],
  ['Trailhead 500', 'Mountain Bikes', 'M500', 1079.99, ['Black', 'Silver', 'Red'], BIKE_SIZES.M, 'M', 'M', 'U', 'Hardtail with hydraulic disc brakes for weekend trails.'],
  ['Trailhead 200', 'Mountain Bikes', 'M200', 619.99, ['Black', 'Red'], BIKE_SIZES.M, 'M', 'L', 'U', 'Entry mountain bike: durable, simple, ready for dirt roads.'],
  ['Velocity R150', 'Road Bikes', 'R150', 3578.27, ['Red', 'Black'], BIKE_SIZES.R, 'R', 'H', 'U', 'Race-proven aero road bike with electronic shifting.'],
  ['Velocity R450', 'Road Bikes', 'R450', 1457.99, ['Red', 'Black', 'Yellow'], BIKE_SIZES.R, 'R', 'M', 'U', 'Endurance road bike with a relaxed fit for long days.'],
  ['Velocity R650', 'Road Bikes', 'R650', 782.99, ['Red', 'Black'], BIKE_SIZES.R, 'R', 'M', 'U', 'Aluminium road bike, light and stiff, a club-ride favourite.'],
  ['Velocity R750', 'Road Bikes', 'R750', 539.99, ['Black'], BIKE_SIZES.R, 'R', 'L', 'U', 'First road bike: forgiving geometry and easy gearing.'],
  ['Wayfarer T1000', 'Touring Bikes', 'T1000', 2384.07, ['Blue', 'Yellow'], BIKE_SIZES.T, 'T', 'H', 'U', 'Expedition touring bike: steel frame, racks front and rear.'],
  ['Wayfarer T3000', 'Touring Bikes', 'T3000', 742.35, ['Blue', 'Yellow'], BIKE_SIZES.T, 'T', 'L', 'U', 'Commuter and light touring bike with fenders included.'],
  ['Current E700', 'Electric Bikes', 'E700', 2899.0, ['Grey', 'Blue'], ['S', 'M', 'L'], 'T', 'M', 'U', 'City e-bike with mid-drive motor and 90 km range.'],
  ['Current E900', 'Electric Bikes', 'E900', 4199.0, ['Grey'], ['M', 'L'], 'M', 'H', 'U', 'Electric mountain bike: 150 mm travel, 750 Wh battery.'],
  ['HL Mountain Frame', 'Mountain Frames', 'FM-H', 1364.5, ['Black', 'Silver'], ['38', '42', '46'], 'M', 'H', 'U', 'Carbon frame used on the Summit Ridge series.'],
  ['ML Mountain Frame', 'Mountain Frames', 'FM-M', 348.76, ['Black'], ['38', '42', '46'], 'M', 'M', 'U', 'Aluminium frame used on the Trailhead series.'],
  ['HL Road Frame', 'Road Frames', 'FR-H', 1431.5, ['Red', 'Black'], ['44', '52', '58', '62'], 'R', 'H', 'U', 'Aero carbon frame.'],
  ['ML Road Frame', 'Road Frames', 'FR-M', 594.83, ['Red'], ['44', '52', '58'], 'R', 'M', 'U', 'Aluminium road frame.'],
  ['Touring Frame', 'Touring Frames', 'FT', 1003.91, ['Blue', 'Yellow'], ['46', '54', '62'], 'T', 'M', 'U', 'Chromoly touring frame with rack mounts.'],
  ['HL Mountain Front Wheel', 'Wheels', 'WM-H', 300.21, ['Black'], [''], 'M', 'H', '', 'Tubeless carbon front wheel.'],
  ['HL Road Front Wheel', 'Wheels', 'WR-H', 330.06, ['Black'], [''], 'R', 'H', '', 'Deep-section carbon front wheel.'],
  ['Touring Rear Wheel', 'Wheels', 'WT', 245.01, ['Black'], [''], 'T', 'M', '', '36-spoke rear wheel built for loads.'],
];
// Bought-in components and accessories: [name, subcategory, code, price, colors, sizes]
const BOUGHT = [
  ['Riser Handlebar', 'Handlebars', 'HB-R', 120.27, ['Black'], ['']], ['Drop Handlebar', 'Handlebars', 'HB-D', 89.9, ['Black', 'Silver'], ['']],
  ['Press-Fit Bottom Bracket', 'Bottom Brackets', 'BB-P', 53.99, [''], ['']], ['Threaded Bottom Bracket', 'Bottom Brackets', 'BB-T', 41.5, [''], ['']],
  ['Hydraulic Disc Brake Set', 'Brakes', 'BR-H', 189.0, ['Black'], ['']], ['Rim Brake Set', 'Brakes', 'BR-R', 64.0, ['Silver'], ['']],
  ['11-Speed Chain', 'Chains', 'CH-11', 34.2, ['Silver'], ['']], ['12-Speed Chain', 'Chains', 'CH-12', 48.9, ['Silver'], ['']],
  ['Compact Crankset', 'Cranksets', 'CS-C', 256.0, ['Black'], ['']], ['MTB 1x Crankset', 'Cranksets', 'CS-M', 299.0, ['Black'], ['']],
  ['Rear Derailleur 12s', 'Derailleurs', 'RD-12', 145.0, ['Black'], ['']], ['Front Derailleur', 'Derailleurs', 'FD', 59.0, ['Silver'], ['']],
  ['Suspension Fork 120', 'Forks', 'FK-120', 649.0, ['Black'], ['']], ['Carbon Road Fork', 'Forks', 'FK-RC', 299.0, ['Black'], ['']],
  ['Integrated Headset', 'Headsets', 'HS-I', 59.9, ['Black'], ['']],
  ['Flat Pedals', 'Pedals', 'PD-F', 49.99, ['Black', 'Red'], ['']], ['Clipless Road Pedals', 'Pedals', 'PD-R', 129.0, ['Black'], ['']],
  ['Comfort Saddle', 'Saddles', 'SE-C', 39.99, ['Black'], ['']], ['Race Saddle', 'Saddles', 'SE-R', 109.0, ['Black', 'White'], ['']],
  ['Team Bib-Shorts', 'Bib-Shorts', 'SB', 89.99, ['Black'], CLOTH], ['Summit Cycling Cap', 'Caps', 'CA', 8.99, ['Multi'], ['']],
  ['Full-Finger Gloves', 'Gloves', 'GL-F', 37.99, ['Black'], CLOTH], ['Half-Finger Gloves', 'Gloves', 'GL-H', 24.49, ['Black'], CLOTH],
  ['Long-Sleeve Logo Jersey', 'Jerseys', 'LJ', 49.99, ['Multi'], CLOTH], ['Short-Sleeve Classic Jersey', 'Jerseys', 'SJ', 53.99, ['Yellow', 'Blue'], CLOTH],
  ['Trail Shorts', 'Shorts', 'SH-T', 69.99, ['Black'], CLOTH], ['Racing Socks', 'Socks', 'SO', 8.99, ['White'], ['M', 'L']],
  ['Thermal Tights', 'Tights', 'TG', 74.99, ['Black'], CLOTH], ['Wind Vest', 'Vests', 'VE', 63.5, ['Blue'], CLOTH],
  ['Hitch Rack 4-Bike', 'Bike Racks', 'RA-H', 120.0, ['Black'], ['']], ['Workshop Bike Stand', 'Bike Stands', 'ST', 159.0, ['Silver'], ['']],
  ['Water Bottle 750 ml', 'Bottles and Cages', 'WB', 4.99, ['Clear'], ['']], ['Bottle Cage', 'Bottles and Cages', 'BC', 9.99, ['Black'], ['']],
  ['Bike Wash', 'Cleaners', 'CL', 7.95, [''], ['']], ['Clip-On Fenders', 'Fenders', 'FE', 21.98, ['Black'], ['']],
  ['Trail Helmet', 'Helmets', 'HL-T', 34.99, ['Black', 'Red', 'Blue'], ['M', 'L']], ['Road Aero Helmet', 'Helmets', 'HL-R', 149.0, ['White', 'Black'], ['M', 'L']],
  ['Hydration Pack 2 L', 'Hydration Packs', 'HY', 54.99, ['Silver'], ['']], ['Headlight 1200 lm', 'Lights', 'LT-H', 44.99, ['Black'], ['']],
  ['Taillight', 'Lights', 'LT-T', 13.99, ['Red'], ['']], ['Cable Lock', 'Locks', 'LO-C', 25.0, ['Black'], ['']], ['U-Lock', 'Locks', 'LO-U', 59.0, ['Black'], ['']],
  ['Waterproof Panniers', 'Panniers', 'PA', 125.0, ['Grey'], ['']], ['Mini Pump', 'Pumps', 'PU-M', 19.99, ['Silver'], ['']], ['Floor Pump', 'Pumps', 'PU-F', 39.99, ['Silver'], ['']],
  ['Mountain Tire 29"', 'Tires and Tubes', 'TI-M', 35.0, ['Black'], ['']], ['Road Tire 700x28', 'Tires and Tubes', 'TI-R', 32.6, ['Black'], ['']],
  ['Inner Tube', 'Tires and Tubes', 'TU', 4.99, [''], ['']], ['Patch Kit', 'Tires and Tubes', 'PK', 2.29, [''], ['']],
];

const VENDORS = ['Apex Components', 'Blue Ridge Supply', 'Cascade Cycle Parts', 'Delta Drivetrain Co.', 'Evergreen Textiles', 'Frontier Wheels', 'Granite Fasteners', 'Harbor Imports',
  'Ironwood Tubing', 'Juniper Saddlery', 'Keystone Bearings', 'Lakeside Plastics', 'Meridian Optics', 'Northern Rubber Works', 'Orchard Apparel', 'Pinnacle Brakes',
  'Quarry Metals', 'Redwood Packaging', 'Silverline Chains', 'Tidewater Logistics', 'Upland Outdoor Gear', 'Vista Lighting', 'Westwind Composites', 'Yellowstone Tools'];
const STORE_A = ['Alpine', 'Coastal', 'Downtown', 'Metro', 'Valley', 'Riverside', 'Peak', 'Urban', 'Prairie', 'Canyon', 'Harbor', 'Granite', 'Cedar', 'Northern', 'Sunset', 'Lakeside',
  'Highland', 'Redwood', 'Pioneer', 'Evergreen', 'Golden', 'Liberty', 'Twin Peaks', 'Old Town'];
const STORE_B = ['Bike Shop', 'Cycles', 'Sports', 'Outfitters', 'Wheel Works', 'Bike Center', 'Pro Cycles', 'Cycle Supply', 'Bicycle Co.', 'Ride Shop', 'Spoke & Chain', 'Trail Store'];
const REVIEW_TEXT = {
  5: ['Best bike I have owned. Climbs like a goat and descends with confidence.', 'Superb quality, fast delivery, would buy again.', 'Light, stiff and comfortable on long rides.', 'Exactly as described. The fit is perfect.'],
  4: ['Very good overall; the stock saddle is a bit firm.', 'Great value for the price. Took a weekend to dial in.', 'Solid and well finished. Instructions could be clearer.'],
  3: ['Does the job, nothing special.', 'Good product but delivery took two weeks.', 'Average. Sizing runs small.'],
  2: ['Paint chipped after a month.', 'Had to replace the cable on day one.'],
  1: ['Arrived damaged; support sorted it out but it took a while.'],
};

// --- Rows ---
export function buildRows() {
  const rows = {};
  const push = (table, row) => (rows[table] ??= []).push(row);
  const person = () => [pick(FIRSTS), pick(LASTS)];
  const mail = (f, l, domain) => `${f}.${l}`.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z.]+/g, '') + '@' + domain;
  const phone = (cc) => cc === 'US' || cc === 'CA' ? `+1 ${between(200, 989)} 555 ${String(between(100, 9999)).padStart(4, '0')}`
    : `+${{ FR: 33, DE: 49, GB: 44, AU: 61 }[cc]} ${between(1, 9)} ${String(between(1000, 9999))} ${String(between(1000, 9999))}`;

  // HR
  DEPARTMENTS.forEach(([DepartmentName, GroupName]) => push('Departments', { DepartmentName, GroupName }));
  push('Shifts', { ShiftName: 'Day', StartTime: '1899-12-30 07:00', EndTime: '1899-12-30 15:00' });
  push('Shifts', { ShiftName: 'Evening', StartTime: '1899-12-30 15:00', EndTime: '1899-12-30 23:00' });
  push('Shifts', { ShiftName: 'Night', StartTime: '1899-12-30 23:00', EndTime: '1899-12-30 07:00' });
  const dep = (n) => DEPARTMENTS.findIndex(([d]) => d === n) + 1;
  const employees = [];
  const hire = (title, department, manager, rate, salaried = true, name = person()) => {
    const id = employees.length + 1;
    const hired = utc(2008 + rnd(17), 1 + rnd(12), 1 + rnd(28));
    const e = { FirstName: name[0], LastName: name[1], JobTitle: title, DepartmentID: dep(department), ManagerID: manager, NationalIDNumber: String(100000000 + rnd(899999999)),
      BirthDate: iso(utc(1962 + rnd(40), 1 + rnd(12), 1 + rnd(28))), HireDate: iso(hired), Gender: chance(0.5) ? 'M' : 'F', MaritalStatus: chance(0.55) ? 'M' : 'S',
      Email: mail(name[0], name[1], 'summitcycles.example'), Phone: phone('US'), Salaried: salaried, VacationHours: rnd(99), SickLeaveHours: 20 + rnd(60), Active: !(id > 10 && chance(0.04)) };
    employees.push(e);
    // Pay history: hired rate then raises
    let r = rate * (0.8 + rand() * 0.15), t = hired;
    push('PayHistory', { EmployeeID: id, RateChangeDate: iso(t), Rate: round2(r), PayFrequency: salaried ? 'Monthly' : 'Biweekly' });
    for (let k = 0; k < rnd(4); k++) {
      t += (400 + rnd(900)) * DAY; if (t > TODAY) break;
      r *= 1.03 + rand() * 0.07;
      push('PayHistory', { EmployeeID: id, RateChangeDate: iso(t), Rate: round2(r), PayFrequency: salaried ? 'Monthly' : 'Biweekly' });
    }
    return id;
  };
  const ceo = hire('Chief Executive Officer', 'Executive', null, 125.5, true, ['Ken', 'Sánchez']);
  const vpSales = hire('Vice President of Sales', 'Sales', ceo, 72.1, true, ['Brian', 'Welcker']);
  const vpProd = hire('Vice President of Production', 'Production', ceo, 68.0);
  const cfo = hire('Chief Financial Officer', 'Finance', ceo, 70.5);
  const vpEng = hire('Vice President of Engineering', 'Engineering', ceo, 63.5);
  const mgr = {};
  for (const [d, boss, rate] of [['Marketing', vpSales, 37.5], ['Engineering', vpEng, 43.3], ['Tool Design', vpEng, 29.8], ['Production Control', vpProd, 32.0], ['Quality Assurance', vpProd, 28.8],
    ['Purchasing', vpProd, 30.0], ['Shipping and Receiving', vpProd, 19.2], ['Finance', cfo, 43.3], ['Human Resources', cfo, 27.1], ['Information Services', cfo, 50.5], ['Facilities and Maintenance', vpProd, 24.0]])
    mgr[d] = hire(`${d} Manager`, d, boss, rate);
  const salesMgr = { 'North America': hire('North American Sales Manager', 'Sales', vpSales, 48.1), Europe: hire('European Sales Manager', 'Sales', vpSales, 48.1), Pacific: hire('Pacific Sales Manager', 'Sales', vpSales, 48.1) };
  const supervisors = [1, 2, 3, 4, 5, 6].map((i) => hire(`Production Supervisor - WC${i * 10}`, 'Production', vpProd, 25.0, false));
  for (let i = 0; i < 64; i++) hire(`Production Technician - WC${(1 + (i % 6)) * 10}`, 'Production', supervisors[i % 6], 10 + rand() * 8, false);
  for (const [d, title, n, rate, salaried] of [['Marketing', 'Marketing Specialist', 5, 19.2, true], ['Engineering', 'Design Engineer', 4, 32.7, true], ['Tool Design', 'Tool Designer', 3, 25.0, false],
    ['Production Control', 'Production Control Technician', 4, 16.0, false], ['Quality Assurance', 'Quality Assurance Technician', 4, 14.5, false], ['Purchasing', 'Buyer', 6, 18.3, false],
    ['Shipping and Receiving', 'Shipping and Receiving Clerk', 5, 10.6, false], ['Finance', 'Accountant', 4, 26.4, true], ['Human Resources', 'Human Resources Administrative Assistant', 2, 13.9, false],
    ['Information Services', 'Network Administrator', 3, 32.4, true], ['Facilities and Maintenance', 'Maintenance Technician', 3, 14.0, false]])
    for (let i = 0; i < n; i++) hire(title, d, mgr[d], rate, salaried);
  // Sales reps, one or two per territory
  const salesPeople = [];
  TERRITORIES.forEach(([name, , region], i) => {
    for (let k = 0; k < (i < 5 ? 2 : 1); k++) {
      const id = hire('Sales Representative', 'Sales', salesMgr[region], 23.1);
      salesPeople.push({ EmployeeID: id, TerritoryID: i + 1, SalesQuota: 250000 + rnd(8) * 50000, Bonus: rnd(6) * 1000, CommissionPct: [0.01, 0.012, 0.015, 0.018, 0.02][rnd(5)] });
    }
  });
  rows.Employees = employees;
  rows.SalesPeople = salesPeople;

  // Sales reference
  countries.forEach(([CountryCode, CountryName, Currency]) => push('Countries', { CountryCode, CountryName, Currency }));
  TERRITORIES.forEach(([TerritoryName, CountryCode, Region]) => push('Territories', { TerritoryName, CountryCode, Region }));
  [['Ground (XRQ)', 3.95, 0.99], ['Express (ZY)', 9.95, 1.99], ['Overseas Deluxe', 29.95, 2.99], ['Overnight (J-Fast)', 21.95, 1.29], ['Cargo Transport 5', 8.99, 1.49]]
    .forEach(([ShipMethodName, ShipBase, ShipRate]) => push('ShipMethods', { ShipMethodName, ShipBase, ShipRate }));
  ['In process', 'Approved', 'Backordered', 'Rejected', 'Shipped', 'Cancelled'].forEach((StatusName, i) => push('OrderStatuses', { StatusID: i + 1, StatusName }));
  const OFFERS = [['No Discount', 0, 'No Discount', 'No Discount', FIRST, utc(2027, 12, 31), 0, null], ['Volume Discount 11 to 14', 0.02, 'Volume Discount', 'Reseller', FIRST, utc(2027, 12, 31), 11, 14],
    ['Volume Discount 15 to 24', 0.05, 'Volume Discount', 'Reseller', FIRST, utc(2027, 12, 31), 15, 24], ['Volume Discount 25 to 40', 0.1, 'Volume Discount', 'Reseller', FIRST, utc(2027, 12, 31), 25, 40],
    ['Volume Discount over 40', 0.15, 'Volume Discount', 'Reseller', FIRST, utc(2027, 12, 31), 41, null], ['Summit Ridge 100 Clearance', 0.35, 'Discontinued Product', 'Reseller', utc(2025, 9, 1), utc(2025, 12, 31), 0, null],
    ['Wayfarer T3000 Promotion', 0.15, 'New Product', 'Reseller', utc(2025, 3, 1), utc(2025, 6, 30), 0, null], ['Summer Accessories Sale', 0.1, 'Seasonal Discount', 'Customer', utc(2025, 6, 1), utc(2025, 8, 31), 0, null],
    ['Half-Price Pedal Sale', 0.5, 'Seasonal Discount', 'Customer', utc(2026, 7, 1), utc(2026, 7, 31), 0, null], ['Helmet Week', 0.2, 'Seasonal Discount', 'Customer', utc(2026, 4, 1), utc(2026, 4, 7), 0, null]];
  OFFERS.forEach(([Description, DiscountPct, OfferType, Category, s, e, MinQty, MaxQty]) => push('SpecialOffers', { Description, DiscountPct, OfferType, Category, StartDate: iso(s), EndDate: iso(e), MinQty, MaxQty }));

  // Production reference
  CATEGORIES.forEach((CategoryName) => push('ProductCategories', { CategoryName }));
  SUBCATS.forEach(([SubcategoryName, CategoryID]) => push('ProductSubcategories', { SubcategoryName, CategoryID }));
  MODELS.forEach(([ModelName, , , , , , , , , Description]) => push('ProductModels', { ModelName, Description }));
  [['Tool Crib', 0, 0], ['Sheet Metal Racks', 0, 0], ['Paint Shop', 0, 0], ['Frame Forming', 22.5, 96], ['Frame Welding', 25, 108], ['Debur and Polish', 14.5, 120],
    ['Paint', 15.75, 120], ['Specialized Paint', 18, 80], ['Subassembly', 12.25, 120], ['Final Assembly', 12.25, 120], ['Finished Goods Storage', 0, 0], ['Miscellaneous Storage', 0, 0]]
    .forEach(([LocationName, CostRate, Availability]) => push('Locations', { LocationName, CostRate, Availability }));
  ['Brake assembly not as ordered', 'Color incorrect', 'Gouge in metal', 'Drill pattern incorrect', 'Handling damage', 'Paint process failed', 'Primer process failed',
    'Seat assembly not as ordered', 'Thermoform temperature too high', 'Trim length too long', 'Wheel misaligned', 'Stress test failed'].forEach((ReasonName) => push('ScrapReasons', { ReasonName }));

  const products = [];   // { id, sub, cat, price, cost, make, finished, model, name, sell }
  const addProduct = (p) => { const id = products.length + 1; products.push({ ...p, id }); return id; };
  MODELS.forEach(([model, subName, code, price, colors, sizes, line, cls, style], m) => {
    const s = sub(subName), isBike = SUBCATS[s - 1][1] === 1;
    for (const color of colors) for (const size of sizes) {
      const sell = isBike && m === 0 ? utc(2024, 1, 1) : utc(2024, 1 + rnd(3), 1);
      const discontinued = model === 'Summit Ridge 100' && color === 'Silver';
      addProduct({ sub: s, cat: SUBCATS[s - 1][1], model: m + 1, make: true, finished: isBike || subName === 'Wheels', price: round2(price * (1 + (sizes.indexOf(size) % 3) * 0.004)),
        cost: round2(price * (0.36 + rand() * 0.08)), name: `${model}${color ? ', ' + color : ''}${size ? ', ' + size : ''}`, number: `${isBike ? 'BK-' : ''}${code}-${color.slice(0, 1)}${size ? '-' + size : ''}`,
        color, size, line, cls, style, weight: isBike ? round2(7 + rand() * 9) : round2(0.8 + rand() * 2), days: isBike ? 4 : 1, sell, end: discontinued ? utc(2025, 12, 31) : null, discontinued });
    }
  });
  BOUGHT.forEach(([name, subName, code, price, colors, sizes]) => {
    const s = sub(subName), cat = SUBCATS[s - 1][1];
    for (const color of colors) for (const size of sizes)
      addProduct({ sub: s, cat, model: null, make: false, finished: cat !== 2, price, cost: round2(price * (0.32 + rand() * 0.1)), name: `${name}${color && colors.length > 1 ? ', ' + color : ''}${size ? ', ' + size : ''}`,
        number: `${code}${color && colors.length > 1 ? '-' + color.slice(0, 3).toUpperCase() : ''}${size ? '-' + size : ''}`, color: color || null, size: size || null,
        line: cat === 3 ? 'S' : null, cls: null, style: cat === 3 ? 'U' : null, weight: null, days: 0, sell: utc(2024, 1, 1), end: null, discontinued: name === 'Patch Kit' });
  });
  rows.Products = products.map((p) => ({ ProductNumber: p.number, ProductName: p.name, SubcategoryID: p.sub, ProductModelID: p.model, Color: p.color || null, Size: p.size || null, Weight: p.weight,
    StandardCost: p.cost, ListPrice: p.price, MakeFlag: p.make, FinishedGoods: p.finished, SafetyStockLevel: p.cat === 1 ? 100 : p.cat === 2 ? 500 : 4, ReorderPoint: p.cat === 1 ? 75 : p.cat === 2 ? 375 : 3,
    DaysToManufacture: p.days, ProductLine: p.line, Class: p.cls, Style: p.style, SellStartDate: iso(p.sell), SellEndDate: p.end && iso(p.end), Discontinued: p.discontinued }));
  // List price history for bikes: two earlier prices
  for (const p of products.filter((x) => x.cat === 1)) {
    const a = round2(p.price * 0.93), b = round2(p.price * 0.97);
    push('ListPriceHistory', { ProductID: p.id, StartDate: iso(utc(2024, 1, 1)), EndDate: iso(utc(2024, 12, 31)), ListPrice: a });
    push('ListPriceHistory', { ProductID: p.id, StartDate: iso(utc(2025, 1, 1)), EndDate: iso(utc(2025, 12, 31)), ListPrice: b });
    push('ListPriceHistory', { ProductID: p.id, StartDate: iso(utc(2026, 1, 1)), EndDate: null, ListPrice: p.price });
  }
  // Inventory: finished goods in storage, components on the line
  for (const p of products) {
    const locs = p.finished ? [11, ...(chance(0.3) ? [12] : [])] : p.make ? [4 + rnd(3), 9] : [1 + rnd(2), ...(chance(0.5) ? [9] : [])];
    for (const LocationID of locs) push('ProductInventory', { ProductID: p.id, LocationID, Shelf: String.fromCharCode(65 + rnd(12)), Bin: 1 + rnd(20),
      Quantity: p.discontinued ? rnd(4) : chance(0.12) ? rnd(p.cat === 1 ? 60 : 5) : (p.cat === 1 ? 40 : 80) + rnd(400) });
  }
  // Bill of materials: bike = frame + 2 wheels + fork + bars + brakes + chain + crank + derailleur + saddle + pedals
  const firstOf = (subName) => products.filter((p) => p.sub === sub(subName)).map((p) => p.id);
  const frameFor = { M: firstOf('Mountain Frames'), R: firstOf('Road Frames'), T: firstOf('Touring Frames') };
  for (const p of products.filter((x) => x.cat === 1)) {
    const parts = [[pick(frameFor[p.line] ?? frameFor.T), 1, 1], [pick(firstOf('Wheels')), 2, 1], [pick(firstOf('Forks')), 1, 1], [pick(firstOf('Handlebars')), 1, 2],
      [pick(firstOf('Brakes')), 1, 2], [pick(firstOf('Chains')), 1, 2], [pick(firstOf('Cranksets')), 1, 2], [pick(firstOf('Derailleurs')), 1, 2], [pick(firstOf('Saddles')), 1, 2], [pick(firstOf('Pedals')), 2, 2]];
    for (const [ComponentID, PerAssemblyQty, BOMLevel] of parts) push('BillOfMaterials', { AssemblyID: p.id, ComponentID, PerAssemblyQty, BOMLevel });
  }
  for (const f of products.filter((x) => [sub('Mountain Frames'), sub('Road Frames'), sub('Touring Frames')].includes(x.sub))) {
    push('BillOfMaterials', { AssemblyID: f.id, ComponentID: pick(firstOf('Headsets')), PerAssemblyQty: 1, BOMLevel: 3 });
    push('BillOfMaterials', { AssemblyID: f.id, ComponentID: pick(firstOf('Bottom Brackets')), PerAssemblyQty: 1, BOMLevel: 3 });
  }

  // Customers: stores (resellers, a sales rep) and individuals (online)
  const customers = [];
  const repsOf = (t) => salesPeople.filter((s) => s.TerritoryID === t).map((s) => s.EmployeeID);
  const usedStores = new Set();
  for (let i = 0; i < 1600; i++) {
    const t = 1 + rnd(TERRITORIES.length), [, cc, , cities] = TERRITORIES[t - 1], [city, state, zip] = pick(cities);
    const store = i < 420;
    let StoreName = null;
    if (store) { do StoreName = `${pick(STORE_A)} ${pick(STORE_B)}`; while (usedStores.has(StoreName) && usedStores.size < 280); if (usedStores.has(StoreName)) StoreName += ` of ${city}`; usedStores.add(StoreName); }
    const [f, l] = person();
    customers.push({ AccountNumber: `AW${String(i + 1).padStart(8, '0')}`, CustomerType: store ? 'Store' : 'Individual', StoreName, FirstName: f, LastName: l,
      Email: mail(f, l, store ? StoreName.toLowerCase().replace(/[^a-z]+/g, '') + '.example' : pick(['mail.example', 'inbox.example', 'post.example'])), Phone: phone(cc),
      AddressLine: `${between(1, 9800)} ${pick(STREETS)}`, City: city, StateProvince: state, PostalCode: `${zip}${String(between(0, 99)).padStart(2, '0')}`.trim(), CountryCode: cc,
      TerritoryID: t, SalesPersonID: store ? pick(repsOf(t)) : null, CreditLimit: store ? [5000, 10000, 25000, 50000, 100000][rnd(5)] : 0,
      CustomerSince: iso(utc(2018 + rnd(8), 1 + rnd(12), 1 + rnd(28))) });
  }
  rows.Customers = customers;

  // Sales orders over 35 months, with growth and a spring/summer peak
  const orders = [], details = [];
  const bikes = products.filter((p) => p.cat === 1), accessories = products.filter((p) => p.cat >= 3), components = products.filter((p) => p.cat === 2);
  const offerFor = (qty, p, day) => {
    if (p.name.startsWith('Summit Ridge 100') && day >= utc(2025, 9, 1) && day <= utc(2025, 12, 31)) return 6;
    if (p.name.startsWith('Wayfarer T3000') && day >= utc(2025, 3, 1) && day <= utc(2025, 6, 30)) return 7;
    if (qty > 40) return 5; if (qty >= 25) return 4; if (qty >= 15) return 3; if (qty >= 11) return 2; return 1;
  };
  const DISC = [0, 0, 0.02, 0.05, 0.1, 0.15, 0.35, 0.15, 0.1, 0.5, 0.2];
  for (let t = FIRST; t <= LAST; t += DAY) {
    const d = new Date(t), month = d.getUTCMonth(), growth = 1 + (t - FIRST) / (LAST - FIRST) * 0.8;
    const season = [0.6, 0.7, 1, 1.3, 1.5, 1.5, 1.4, 1.3, 1.1, 0.9, 0.8, 1.2][month];
    const n = Math.round((5 + rand() * 4) * growth * season * (d.getUTCDay() === 0 ? 0.5 : 1));
    for (let k = 0; k < n; k++) {
      const store = chance(0.3), c = store ? rnd(420) : 420 + rnd(1180), cust = customers[c];
      const age = (TODAY - t) / DAY;
      const StatusID = age > 20 ? (chance(0.015) ? 6 : chance(0.01) ? 4 : 5) : age > 10 ? (chance(0.2) ? 3 : 5) : age > 7 ? 2 : 1;
      const ShipMethodID = store ? (cust.CountryCode === 'US' ? 5 : 3) : cust.CountryCode === 'US' || cust.CountryCode === 'CA' ? 1 : 3;
      const id = orders.length + 1;
      const lines = [];
      const want = store ? 2 + rnd(9) : chance(0.7) ? 1 : 2 + rnd(2), used = new Set();
      for (let l = 0; l < want; l++) {
        const pool = store ? (chance(0.45) ? bikes : chance(0.5) ? accessories : components) : chance(0.35) ? bikes : accessories;
        const p = pick(pool);
        if (used.has(p.id) || (p.end && t > p.end) || t < p.sell) continue;
        used.add(p.id);
        const qty = store ? (p.cat === 1 || p.price > 200 ? 1 + rnd(12) : 4 + rnd(40)) : 1 + (p.cat === 1 ? 0 : rnd(3));
        let offer = store ? offerFor(qty, p, t) : 1;
        if (!store && p.cat === 4 && t >= utc(2025, 6, 1) && t <= utc(2025, 8, 31)) offer = 8;
        if (!store && p.sub === sub('Pedals') && t >= utc(2026, 7, 1) && t <= utc(2026, 7, 31)) offer = 9;
        if (!store && p.sub === sub('Helmets') && t >= utc(2026, 4, 1) && t <= utc(2026, 4, 7)) offer = 10;
        const UnitPrice = store ? round2(p.price * 0.6) : p.price;   // resellers buy at 60 % of list
        lines.push({ SalesOrderID: id, ProductID: p.id, OrderQty: qty, UnitPrice, UnitPriceDiscount: DISC[offer], SpecialOfferID: offer,
          LineTotal: Math.round(qty * UnitPrice * (1 - DISC[offer]) * 10000) / 10000,   // the calculated field, as the write layer stores it
          CarrierTrackingNumber: store && StatusID === 5 ? `${(rnd(0xfffff) + 0x10000).toString(16).toUpperCase()}-${rnd(10000)}-${(rnd(0xff) + 16).toString(16).toUpperCase()}` : null });
      }
      if (!lines.length) continue;
      const sum = round2(lines.reduce((a, x) => a + x.OrderQty * x.UnitPrice * (1 - x.UnitPriceDiscount), 0));
      const shipDays = store ? 7 : 3 + rnd(4);
      orders.push({ OrderNumber: `SO${String(43658 + id)}`, OrderDate: iso(t), DueDate: iso(t + (shipDays + 5) * DAY), ShipDate: StatusID === 5 ? iso(t + shipDays * DAY) : null, StatusID,
        OnlineOrder: !store, CustomerID: c + 1, SalesPersonID: store ? cust.SalesPersonID : null, TerritoryID: cust.TerritoryID, ShipMethodID,
        PurchaseOrderNumber: store ? `PO${between(10000, 99999)}${between(1000, 9999)}` : null, SubTotal: sum, TaxAmt: round2(sum * 0.08), Freight: round2(sum * 0.025),
        Comment: StatusID === 3 ? 'Waiting for frames from the plant.' : StatusID === 4 ? 'Credit limit exceeded.' : null });
      details.push(...lines);
    }
  }
  // Yearly quotas around what each rep sold over the last 12 months: some beat it, some miss it
  const sold = new Map();
  for (const o of orders) if (o.SalesPersonID && o.OrderDate >= DATES.last12 && ![4, 6].includes(o.StatusID)) sold.set(o.SalesPersonID, (sold.get(o.SalesPersonID) ?? 0) + o.SubTotal);
  for (const sp of salesPeople) sp.SalesQuota = Math.round((sold.get(sp.EmployeeID) ?? 500000) * (0.8 + rand() * 0.45) / 10000) * 10000;
  rows.SalesOrders = orders;
  rows.SalesOrderDetails = details;

  // Product reviews
  for (let i = 0; i < 180; i++) {
    const p = pick(chance(0.6) ? bikes : accessories), rating = [5, 5, 5, 4, 4, 4, 3, 3, 2, 1][rnd(10)], [f, l] = person();
    push('ProductReviews', { ProductID: p.id, ReviewerName: `${f} ${l.slice(0, 1)}.`, ReviewDate: iso(FIRST + rnd((LAST - FIRST) / DAY) * DAY), Email: mail(f, l, 'mail.example'), Rating: rating, Comments: pick(REVIEW_TEXT[rating]) });
  }

  // Work orders for what we make
  const made = products.filter((p) => p.make);
  for (let t = FIRST; t <= LAST; t += DAY) {
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    for (let k = 0; k < 3 + rnd(4); k++) {
      const p = pick(made), qty = p.cat === 1 ? 4 + rnd(40) : 10 + rnd(200), scrap = chance(0.12) ? 1 + rnd(Math.max(1, Math.round(qty * 0.05))) : 0;
      const due = t + (p.days + 6) * DAY, end = t + (p.days + rnd(9)) * DAY;
      push('WorkOrders', { ProductID: p.id, OrderQty: qty, ScrappedQty: scrap, StartDate: iso(t), EndDate: end <= TODAY && !(t > utc(2026, 9, 1) && chance(0.04)) ? iso(end) : null, DueDate: iso(due),
        ScrapReasonID: scrap ? 1 + rnd(12) : null, ShiftID: 1 + rnd(3), LocationID: p.cat === 1 ? 10 : 4 + rnd(3) });
    }
  }

  // Vendors, what they sell us, purchase orders
  VENDORS.forEach((VendorName, i) => {
    const cc = pick(['US', 'US', 'US', 'CA', 'DE', 'GB', 'FR', 'AU']);
    push('Vendors', { AccountNumber: VendorName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) + String(i + 1).padStart(4, '0'), VendorName, CreditRating: [1, 1, 1, 2, 2, 3, 4, 5][rnd(8)],
      Preferred: chance(0.6), Active: i !== 7, Website: `https://www.${VendorName.toLowerCase().replace(/[^a-z]+/g, '')}.example`,
      City: pick(TERRITORIES.find(([, c]) => c === cc)[3])[0], CountryCode: cc });
  });
  const bought = products.filter((p) => !p.make);
  const supply = new Map();   // product -> [{ vendor, price, lead }]
  for (const p of bought) for (const v of new Set([1 + rnd(VENDORS.length), ...(chance(0.4) ? [1 + rnd(VENDORS.length)] : [])])) {
    const StandardPrice = round2(p.cost * (0.95 + rand() * 0.1)), AverageLeadTime = [7, 10, 14, 17, 19, 30, 45][rnd(7)];
    push('ProductVendors', { ProductID: p.id, VendorID: v, AverageLeadTime, StandardPrice, LastReceiptCost: round2(StandardPrice * 1.05), MinOrderQty: [1, 10, 50, 100][rnd(4)], MaxOrderQty: [500, 1000, 5000][rnd(3)] });
    (supply.get(v) ?? supply.set(v, []).get(v)).push({ p, StandardPrice, AverageLeadTime });
  }
  const buyers = employees.map((e, i) => ({ ...e, id: i + 1 })).filter((e) => e.JobTitle === 'Buyer').map((e) => e.id);
  const vendorIds = [...supply.keys()];
  let po = 0;
  for (let t = FIRST; t <= LAST; t += 2 * DAY) {
    for (let k = 0; k < 1 + rnd(2); k++) {
      const v = pick(vendorIds), items = supply.get(v), id = ++po, age = (TODAY - t) / DAY;
      const Status = age > 45 ? (chance(0.03) ? 'Rejected' : 'Complete') : age > 10 ? 'Approved' : 'Pending';
      push('PurchaseOrders', { VendorID: v, EmployeeID: pick(buyers), ShipMethodID: 5, OrderDate: iso(t), ShipDate: Status === 'Complete' ? iso(t + 9 * DAY) : null, Status, Freight: round2(20 + rand() * 300) });
      const used = new Set();
      for (let l = 0; l < 1 + rnd(4); l++) {
        const it = pick(items); if (used.has(it.p.id)) continue; used.add(it.p.id);
        const qty = [3, 50, 60, 100, 200, 500][rnd(6)], received = Status === 'Complete' ? qty : Status === 'Approved' && chance(0.3) ? Math.round(qty / 2) : 0;
        push('PurchaseOrderDetails', { PurchaseOrderID: id, ProductID: it.p.id, DueDate: iso(t + it.AverageLeadTime * DAY), OrderQty: qty, UnitPrice: it.StandardPrice,
          ReceivedQty: received, RejectedQty: received && chance(0.1) ? Math.ceil(received * 0.05) : 0 });
      }
    }
  }
  return rows;
}
