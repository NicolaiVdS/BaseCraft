import { describe, expect, it } from 'vitest';
import { contentDisposition, fileStem, oversizedPicture, sanitizeReportHtml, sheetName } from './output';

describe('output checks (G4)', () => {
  it('a picture inlined past the cap is found, however it is placed', () => {
    const big = `data:image/png;base64,${'A'.repeat(1400)}`;
    expect(oversizedPicture(`<img src="${big}">`, 1000)).toBe(true);
    expect(oversizedPicture(`<div style="background:url(${big})">`, 1000)).toBe(true);
    expect(oversizedPicture(`<img src="data:image/png;base64,${'A'.repeat(1300)}">`, 1000)).toBe(false);
    expect(oversizedPicture('<p>data: not a picture</p>', 10)).toBe(false);
  });
  it('sheet and file names', () => {
    expect(sheetName('a/b:c[d]?*\e'.repeat(5))).toHaveLength(31);
    expect(sheetName('')).toBe('Sheet1');
    expect(fileStem('Q "1"/2: x. ')).toBe('Q _1__2_ x');
    expect(fileStem('...')).toBe('_');
  });
  it('Content-Disposition: strict RFC 5987', () => {
    expect(contentDisposition("R é 'a' (b)*.pdf")).toBe("attachment; filename=\"R _ 'a' (b)*.pdf\"; filename*=UTF-8''R%20%C3%A9%20%27a%27%20%28b%29%2A.pdf");
    expect(contentDisposition('a"b;c%.csv')).toContain('filename="a_b_c_.csv"');
  });
});

describe('sanitizeReportHtml', () => {
  const clean = (h: string) => sanitizeReportHtml(h);
  it('removes script, frames, handlers, meta refresh and every URL that leaves the document', () => {
    const hostile = '<html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=http://x"><link rel=import href="http://x"><base href="http://x">'
      + '<style>@import url(http://evil/a.css); a{background:url(http://evil/b.png)} b{background:url(data:image/png;base64,AAAA)} @font-face{src:url(http://bc-print.invalid/doc/fonts/C.ttf)}</style></head>'
      + '<body onload="x()"><script>alert(1)</script><SCRIPT src=//evil/x.js></SCRIPT><iframe src="http://x"></iframe><object data="http://x"></object><embed src="file:///etc/passwd">'
      + '<img src="http://evil/p.png" onerror=alert(1)><img src="data:image/png;base64,AAAA"><a href="javascript:alert(1)">x</a><svg><foreignObject><div>x</div></foreignObject><line x1="0"/></svg>'
      + '<p style="x" onclick=\'y()\'>kept text</p><scr<script>ipt>alert(1)</script></body></html>';
    const out = clean(hostile);
    for (const bad of [/<script/i, /alert/i, /<iframe/i, /<object/i, /<embed/i, /<link/i, /<base/i, /http-equiv/i, /\bon[a-z]+\s*=/i, /evil/i, /javascript:/i, /file:/i, /@import/i, /foreignObject/i, /src=["']?http/i]) expect(out, String(bad)).not.toMatch(bad);
    expect(out).toContain('<meta charset="utf-8">');
    expect(out).toContain('data:image/png;base64,AAAA');
    expect(out).toContain('http://bc-print.invalid/doc/fonts/C.ttf');
    expect(out).toContain('kept text');
    expect(out).toContain('<line x1="0"/>');
  });
  it('leaves an ordinary document alone', () => {
    const doc = '<!doctype html><html><head><meta charset="utf-8"><style>@page { size: A4; margin: 0 }\n@font-face{font-family:C;src:url(fonts/C.ttf)}</style></head><body><div style="left:1px">Total 12 &amp; co</div><svg viewBox="0 0 10 10"><path d="M2 5"/></svg></body></html>';
    expect(clean(doc)).toBe(doc);
  });
});
