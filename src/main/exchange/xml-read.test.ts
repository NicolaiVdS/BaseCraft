import { expect, it } from 'vitest';
import { parseFlatXml, tokens } from './xml-read';

const ACCESS = `﻿<?xml version="1.0" encoding="UTF-8"?>
<dataroot xmlns:od="urn:schemas-microsoft-com:officedata" generated="2026-11-12T10:00:00">
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="Clients"/></xsd:schema>
<Clients>
<N_x00B0_>1</N_x00B0_>
<Nom>Dupont &amp; fils</Nom>
<Quand>2026-01-15T08:09:10</Quand>
</Clients>
<Clients>
<N_x00B0_>2</N_x00B0_>
<Ville><![CDATA[Lyon <1>]]></Ville>
<Nom/>
</Clients>
<Other><X>1</X></Other>
</dataroot>`;

it('reads Access data XML: names unescaped, columns united, dates normalised, other elements skipped', () => {
  const x = parseFlatXml(ACCESS);
  expect(x.row).toBe('Clients');
  expect(x.columns).toEqual(['N°', 'Nom', 'Quand', 'Ville']);
  expect(x.rows).toEqual([['1', 'Dupont & fils', '2026-01-15 08:09:10', ''], ['2', '', '', 'Lyon <1>']]);
});
it('refuses a DTD, entity declarations, nesting inside a field, text between records and non-XML', () => {
  const dtd = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><d><r><a>&x;</a></r></d>';
  for (const bad of [dtd, '<d><r><a><b>1</b></a></r></d>', '<d>stray<r><a>1</a></r></d>', 'not xml', '<d></d>', '<d><r><a>1</a></r>'])
    expect(() => parseFlatXml(bad), bad).toThrow('bc:xmlUnsupported');
});
it('an empty table: the embedded schema names the record element and the fields', () => {
  const x = parseFlatXml('<?xml version="1.0"?><dataroot><xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="dataroot"><xsd:complexType><xsd:sequence><xsd:element ref="Clients" minOccurs="0"/></xsd:sequence></xsd:complexType></xsd:element><xsd:element name="Clients"><xsd:complexType><xsd:sequence><xsd:element name="N_x00B0_" type="xsd:int"/><xsd:element name="Nom" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element></xsd:schema></dataroot>');
  expect(x).toEqual({ row: 'Clients', columns: ['N°', 'Nom'], rows: [] });
});
it('unknown entities stay as written (nothing is resolved)', () => {
  expect(parseFlatXml('<d><r><a>&x; &#65; &#x42;</a></r></d>').rows).toEqual([['&x; A B']]);
});

// The scanner that replaced the regular expression gives its tokens, whatever the text: compared with the expression itself on small random texts.
const OLD = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(!DOCTYPE|!ENTITY)|<(\/?)([^\s/>!?]+)([^>]*?)(\/?)>|([^<]+)/gi;
const oldTokens = (t: string) => [...t.matchAll(OLD)].map((m) => [m[1], !!m[2], !!m[3], m[4], m[5] ?? '', !!m[6], m[7]]);
it('the scanner gives the tokens of the former regular expression on 5,000 random texts', () => {
  const parts = ['<', '>', '/', '!', '?', '-', '[', ']', '<!--', '-->', '<?', '?>', '<![CDATA[', ']]>', '<!DOCTYPE', '<!entity', 'a', 'xs:element', ' ', '\n', '"', '=', '</', '/>', 'name="x"'];
  let seed = 12345;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let k = 0; k < 5000; k++) {
    const t = Array.from({ length: 1 + rnd(14) }, () => parts[rnd(parts.length)]).join('');
    const mine = [...tokens(t)].map((x) => [x[0], x[1], x[2], x[3], x[4], x[5], x[6]]);
    const old = oldTokens(t);
    // a DOCTYPE or ENTITY ends the reading (it is refused): what follows it is not compared
    const cut = old.findIndex((x) => x[1]);
    expect(mine, JSON.stringify(t)).toEqual(cut < 0 ? old : old.slice(0, cut + 1));
  }
});
it('a few kilobytes of "<", of unclosed comments, tags and names cannot make it compute for long', () => {
  for (const unit of ['<', '<!--', '<?', '<![CDATA[', '<a', '< ', '<xs:element ', '<a b="']) {
    const t = Date.now();
    expect(() => parseFlatXml('<dataroot>' + unit.repeat(Math.ceil(200_000 / unit.length)))).toThrow('bc:xmlUnsupported');
    expect(Date.now() - t, unit).toBeLessThan(1500);
  }
});
it('random inputs of 1 KB read in a few milliseconds each', () => {
  const parts = ['<', '>', '/', '<a>', '</a>', '<r>', '</r>', '<dataroot>', '<!--', '-->', '<xs:schema>', '</xs:schema>', 'x', ' ', '&amp;'];
  let seed = 99;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const t = Date.now();
  for (let k = 0; k < 500; k++) {
    let x = ''; while (x.length < 1000) x += parts[rnd(parts.length)];
    try { parseFlatXml(x); } catch { /* refused */ }
  }
  expect(Date.now() - t).toBeLessThan(2500);
});

it('a file whose records each bring a new field name is refused at the width limit, before any table is built', () => {
  const text = `<d>${Array.from({ length: 6000 }, (_, i) => `<r><f${i}/></r>`).join('')}</d>`;
  const t = performance.now();
  expect(() => parseFlatXml(text)).toThrow(/^bc:tooManyColumns\|1999\|2000$/);
  expect(performance.now() - t).toBeLessThan(500);
});

it('the cells of records x fields stay under the table limit', () => {
  const wide = Array.from({ length: 1500 }, (_, i) => `<f${i}/>`).join('');
  const text = `<d><r>${wide}</r>${'<r/>'.repeat(40000)}</d>`;
  expect(() => parseFlatXml(text)).toThrow('bc:fileTooLarge');
});
