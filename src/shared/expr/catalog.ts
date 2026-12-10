// Catalogue des fonctions et des mots-clés : nom canonique (anglais) <-> nom français. Module pur.
import type { FunctionTable } from './ast';
import type { FieldType } from '../field-types';

export type FnCategory = 'text' | 'number' | 'date' | 'logic' | 'conversion' | 'finance' | 'aggregate' | 'domain';
/** `ret` : type du résultat (bindQuery, A3) ; 'arg0' / 'arg1' = type du premier / deuxième argument. */
export interface FnInfo { name: string; fr: string; min: number; max: number; category: FnCategory; ret: FieldType | 'arg0' | 'arg1' }

const RET = new Map(Object.entries({
  shortText: 'Left Right Mid Trim LTrim RTrim UCase LCase Replace Space String Format CStr Str Chr ChrW StrReverse StrConv Hex Oct '
    + 'Partition FormatNumber FormatCurrency FormatPercent FormatDateTime MonthName WeekdayName TypeName '
    + 'DLookup DMin DMax DFirst DLast', // a lookup is any value: shown as text (its column's type is not known here)
  number: 'RGB QBColor Len InStr StrComp Round Int Fix Abs Sgn Sqr Val CInt CLng CDbl Year Month Day Hour Minute Second Weekday DateDiff '
    + 'DatePart Count StDev StDevP Var VarP Asc AscB AscW InStrRev LenB Exp Log Sin Cos Tan Atn Rnd Timer CSng CByte VarType '
    + 'Pmt IPmt PPmt NPer Rate FV PV SLN SYD DDB DCount DSum DAvg DStDev DStDevP DVar DVarP',
  currency: 'CCur',
  dateTime: 'Date Time Now DateAdd DateSerial TimeSerial CDate DateValue TimeValue',
  yesNo: 'IsNull IsNumeric IsDate CBool IsEmpty IsError IsObject IsMissing',
  arg0: 'Nz Sum Avg Min Max First Last CVar',
  arg1: 'IIf Switch Choose',
}).flatMap(([ret, names]) => names.split(' ').map((n) => [n, ret as FnInfo['ret']])));

const f = (category: FnCategory, name: string, fr: string, min: number, max = min): FnInfo =>
  ({ name, fr, min, max, category, ret: RET.get(name)! });

export const FUNCTIONS: FnInfo[] = [
  f('logic', 'IIf', 'VraiFaux', 3), f('logic', 'Nz', 'Nz', 1, 2), f('logic', 'IsNull', 'EstNull', 1),
  f('logic', 'IsNumeric', 'EstNum', 1), f('logic', 'IsDate', 'EstDate', 1), f('logic', 'IsEmpty', 'EstVide', 1),
  f('logic', 'IsError', 'IsError', 1), f('logic', 'IsMissing', 'IsMissing', 1), f('logic', 'IsObject', 'IsObject', 1), f('logic', 'Switch', 'Switch', 2, 254),
  f('logic', 'Choose', 'Choisir', 2, 255),
  f('text', 'Len', 'NbCar', 1), f('text', 'Left', 'Gauche', 2), f('text', 'Right', 'Droite', 2), f('text', 'Mid', 'ExtracChaîne', 2, 3),
  f('text', 'Trim', 'SupprEspace', 1), f('text', 'LTrim', 'SupprGauche', 1), f('text', 'RTrim', 'SupprDroite', 1),
  f('text', 'UCase', 'Majuscule', 1), f('text', 'LCase', 'Minuscule', 1), f('text', 'InStr', 'DansChaîne', 2, 4),
  f('text', 'Replace', 'Remplacer', 3, 6), f('text', 'Space', 'Espace', 1), f('text', 'String', 'Chaîne', 2),
  f('text', 'StrComp', 'CompChaîne', 2, 3), f('text', 'Format', 'Format', 1, 4),
  f('text', 'InStrRev', 'InStrRev', 2, 4), f('text', 'StrReverse', 'StrReverse', 1), f('text', 'StrConv', 'ConvChaîne', 2, 3),
  f('text', 'Chr', 'Car', 1), f('text', 'ChrW', 'ChrW', 1), f('text', 'Asc', 'Asc', 1), f('text', 'AscB', 'AscB', 1), f('text', 'AscW', 'AscW', 1),
  f('text', 'Hex', 'Hex', 1), f('text', 'Oct', 'Oct', 1), f('text', 'LenB', 'NbCarB', 1), f('text', 'Partition', 'Partition', 4),
  f('text', 'FormatNumber', 'FormatNumber', 1, 5), f('text', 'FormatCurrency', 'FormatCurrency', 1, 5),
  f('text', 'FormatPercent', 'FormatPercent', 1, 5), f('text', 'FormatDateTime', 'FormatDateTime', 1, 2),
  f('number', 'Round', 'Round', 1, 2), f('number', 'Int', 'Int', 1), f('number', 'Fix', 'Fix', 1),
  f('number', 'Abs', 'Abs', 1), f('number', 'Sgn', 'Sgn', 1), f('number', 'Sqr', 'Racine', 1),
  f('number', 'Exp', 'Exp', 1), f('number', 'Log', 'Log', 1), f('number', 'Sin', 'Sin', 1), f('number', 'Cos', 'Cos', 1),
  f('number', 'Tan', 'Tan', 1), f('number', 'Atn', 'Atn', 1), f('number', 'Rnd', 'Rnd', 0, 1),
  f('conversion', 'Val', 'Val', 1), f('conversion', 'CStr', 'CChaîne', 1), f('conversion', 'Str', 'Str', 1), f('conversion', 'CInt', 'CEnt', 1),
  f('conversion', 'CLng', 'CLong', 1), f('conversion', 'CDbl', 'CDbl', 1), f('conversion', 'CCur', 'CMonnaie', 1),
  f('conversion', 'CDate', 'CDate', 1), f('conversion', 'CBool', 'CBool', 1),
  f('conversion', 'CSng', 'CSng', 1), f('conversion', 'CByte', 'CByte', 1), f('conversion', 'CVar', 'CVar', 1),
  f('conversion', 'TypeName', 'TypeName', 1), f('conversion', 'RGB', 'RGB', 3), f('conversion', 'QBColor', 'QBColor', 1), f('conversion', 'VarType', 'VarType', 1),
  f('date', 'Date', 'Date', 0), f('date', 'Time', 'Temps', 0), f('date', 'Now', 'Maintenant', 0),
  f('date', 'Year', 'Année', 1), f('date', 'Month', 'Mois', 1), f('date', 'Day', 'Jour', 1), f('date', 'Hour', 'Heure', 1),
  f('date', 'Minute', 'Minute', 1), f('date', 'Second', 'Seconde', 1), f('date', 'Weekday', 'JourSem', 1, 2),
  f('date', 'DateAdd', 'AjDate', 3), f('date', 'DateDiff', 'DiffDate', 3, 5), f('date', 'DatePart', 'PartDate', 2, 4),
  f('date', 'DateValue', 'ValDate', 1), f('date', 'TimeValue', 'TimeValue', 1), f('date', 'Timer', 'Timer', 0),
  f('date', 'MonthName', 'MonthName', 1, 2), f('date', 'WeekdayName', 'WeekdayName', 1, 3),
  f('date', 'DateSerial', 'SérieDate', 3), f('date', 'TimeSerial', 'SérieHeure', 3),
  f('finance', 'Pmt', 'Pmt', 3, 5), f('finance', 'IPmt', 'IPmt', 4, 6), f('finance', 'PPmt', 'PPmt', 4, 6), f('finance', 'NPer', 'NPer', 3, 5),
  f('finance', 'Rate', 'Rate', 3, 6), f('finance', 'FV', 'FV', 3, 5), f('finance', 'PV', 'PV', 3, 5), f('finance', 'SLN', 'SLN', 3),
  f('finance', 'SYD', 'SYD', 4), f('finance', 'DDB', 'DDB', 4, 5),
  // Agrégats : évalués par A3 (SQL d'une requête Regroupement) et A5 (groupes d'un état), refusés ailleurs (aggregateContext).
  f('aggregate', 'Sum', 'Somme', 1), f('aggregate', 'Avg', 'Moyenne', 1), f('aggregate', 'Count', 'Compte', 1),
  f('aggregate', 'Min', 'Min', 1), f('aggregate', 'Max', 'Max', 1), f('aggregate', 'First', 'Premier', 1), f('aggregate', 'Last', 'Dernier', 1),
  f('aggregate', 'StDev', 'StDev', 1), f('aggregate', 'StDevP', 'StDevP', 1),
  f('aggregate', 'Var', 'Var', 1), f('aggregate', 'VarP', 'VarP', 1),
  // Domain functions: a value computed over a table or a query named by a text; run by the data engine (domain.ts), never by LIBRARY.
  f('domain', 'DLookup', 'RechDom', 2, 3), f('domain', 'DCount', 'CpteDom', 2, 3), f('domain', 'DSum', 'SomDom', 2, 3),
  f('domain', 'DAvg', 'MoyDom', 2, 3), f('domain', 'DMin', 'MinDom', 2, 3), f('domain', 'DMax', 'MaxDom', 2, 3),
  f('domain', 'DFirst', 'PremDom', 2, 3), f('domain', 'DLast', 'DernDom', 2, 3),
  f('domain', 'DStDev', 'DStDev', 2, 3), f('domain', 'DStDevP', 'DStDevP', 2, 3), // measured in the French Access of this PC (BuildCriteria): RechDom, CpteDom, SomDom, MoyDom, MinDom, MaxDom, PremDom, DernDom exist, these four have no French name
  f('domain', 'DVar', 'DVar', 2, 3), f('domain', 'DVarP', 'DVarP', 2, 3),
];

/** French names written before they were checked against Access (BuildCriteria in a French Access gives these back unchanged, so Access does not know them): still read when typed, no longer shown. */
export const FR_ALIASES: Record<string, string> = {
  'EstErreur': 'IsError',
  'EstAbsent': 'IsMissing',
  'EstObjet': 'IsObject',
  'Choix': 'Switch',
  'SupprEspaceG': 'LTrim',
  'SupprEspaceD': 'RTrim',
  'DansChaîneRev': 'InStrRev',
  'InverseChaîne': 'StrReverse',
  'CarW': 'ChrW',
  'NbOctets': 'LenB',
  'FormatNombre': 'FormatNumber',
  'FormatMonétaire': 'FormatCurrency',
  'FormatPourcentage': 'FormatPercent',
  'FormatDateHeure': 'FormatDateTime',
  'Arrondi': 'Round',
  'Ent': 'Int',
  'Tronque': 'Fix',
  'Signe': 'Sgn',
  'RacineCarrée': 'Sqr',
  'Alea': 'Rnd',
  'CEntLong': 'CLng',
  'CRéel': 'CDbl',
  'CMonétaire': 'CCur',
  'CSimple': 'CSng',
  'COctet': 'CByte',
  'NomType': 'TypeName',
  'RVB': 'RGB',
  'CouleurQB': 'QBColor',
  'TypeVar': 'VarType',
  'ValTemps': 'TimeValue',
  'Minuteur': 'Timer',
  'NomMois': 'MonthName',
  'NomJour': 'WeekdayName',
  'EcartType': 'StDev',
  'EcartTypeP': 'StDevP',
  // the French names of the standard deviation and variance domain functions, written before they were measured (Access has none for them)
  'EcartTypeDom': 'DStDev',
  'EcartTypePDom': 'DStDevP',
  'VarDom': 'DVar',
  'VarPDom': 'DVarP',
};

/** The domain functions (DLookup, DCount…): run by the data engine over a table or a query named by text. */
export const DOMAIN_FUNCTIONS: ReadonlySet<string> = new Set(FUNCTIONS.filter((x) => x.category === 'domain').map((x) => x.name));

/** Noms canoniques des fonctions d'agrégat. */
export const AGGREGATES: ReadonlySet<string> = new Set(FUNCTIONS.filter((x) => x.category === 'aggregate').map((x) => x.name));

/** Nom canonique -> arité, pour `parseCanonical`. */
export const FUNCTION_TABLE: FunctionTable = Object.fromEntries(FUNCTIONS.map((x) => [x.name, { min: x.min, max: x.max }]));
/** What a table's validation rule, default value or calculated field may call: Access refuses the domain functions there ("Undefined function 'DCount' in validation expression or default value"). */
export const RULE_FUNCTION_TABLE: FunctionTable = Object.fromEntries(FUNCTIONS.filter((x) => x.category !== 'domain').map((x) => [x.name, { min: x.min, max: x.max }]));

export type KeywordName = 'And' | 'Or' | 'Not' | 'Xor' | 'Eqv' | 'Imp' | 'Mod' | 'Like' | 'Between' | 'In' | 'Is' | 'Null' | 'True' | 'False';
export const KEYWORDS: Record<KeywordName, { fr: string }> = {
  And: { fr: 'Et' }, Or: { fr: 'Ou' }, Not: { fr: 'Pas' }, Xor: { fr: 'OuX' }, Eqv: { fr: 'Eqv' }, Imp: { fr: 'Imp' }, Mod: { fr: 'Mod' }, Like: { fr: 'Comme' },
  Between: { fr: 'Entre' }, In: { fr: 'Dans' }, Is: { fr: 'Est' }, Null: { fr: 'Null' }, True: { fr: 'Vrai' }, False: { fr: 'Faux' },
};
