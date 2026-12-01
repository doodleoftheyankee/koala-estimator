import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCsv, parseCsvRecords } from './csv';

describe('parseCsv: RFC 4180', () => {
  it('splits fields on commas and records on CRLF or LF', () => {
    expect(parseCsv('a,b,c\r\n1,2,3\r\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r1,2\r')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps empty fields, including a trailing one', () => {
    expect(parseCsv('a,,c,\n,,,\n')).toEqual([
      ['a', '', 'c', ''],
      ['', '', '', ''],
    ]);
  });

  it('reads quoted fields with commas, doubled quotes and line breaks', () => {
    expect(parseCsv('"Closed Cell 2"" LP, Sales","x"\r\n')).toEqual([['Closed Cell 2" LP, Sales', 'x']]);
    expect(parseCsv('id,notes\r\n1,"line one\r\nline two, still notes"\r\n2,next\r\n')).toEqual([
      ['id', 'notes'],
      ['1', 'line one\r\nline two, still notes'],
      ['2', 'next'],
    ]);
    expect(parseCsv('"""quoted"""')).toEqual([['"quoted"']]);
    expect(parseCsv('"",""\n')).toEqual([['', '']]);
  });

  it('drops a byte order mark at the start only', () => {
    expect(parseCsv('﻿Id,Name\r\n1,Pat\r\n')).toEqual([
      ['Id', 'Name'],
      ['1', 'Pat'],
    ]);
    expect(parseCsv('a,﻿b')).toEqual([['a', '﻿b']]);
  });

  it('ignores blank lines, including the blank line at the end of the file', () => {
    expect(parseCsv('a,b\r\n\r\n1,2\r\n\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('﻿')).toEqual([]);
    expect(parseCsv('\r\n\n')).toEqual([]);
  });

  it('keeps a record of one empty quoted field (it is not a blank line)', () => {
    expect(parseCsv('a\n""\nb\n')).toEqual([['a'], [''], ['b']]);
  });

  it('is lenient where a file is slightly off, and never throws', () => {
    // A quote inside an unquoted field is a character.
    expect(parseCsv('12" pipe,ok')).toEqual([['12" pipe', 'ok']]);
    // Spaces before an opening quote are dropped; padding after a closing quote too.
    expect(parseCsv('a, "b, c" ,d')).toEqual([['a', 'b, c', 'd']]);
    // Text after a closing quote is kept.
    expect(parseCsv('"ab"cd,e')).toEqual([['abcd', 'e']]);
    // A quote left open closes at the end of the file.
    expect(parseCsv('a,"never closed\nstill in it')).toEqual([['a', 'never closed\nstill in it']]);
    expect(() => parseCsv('"')).not.toThrow();
    expect(parseCsv('"')).toEqual([['']]);
  });

  it('never throws and round-trips what a writer quotes', () => {
    const field = fc.string({ unit: fc.constantFrom('a', 'b', ' ', ',', '"', '\n', '\r\n', '$', 'é') });
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
    fc.assert(
      fc.property(fc.array(fc.array(field, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 6 }), (records) => {
        const text = records.map((r) => r.map(quote).join(',')).join('\r\n');
        expect(parseCsv(text)).toEqual(records);
      }),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(() => parseCsv(s)).not.toThrow();
      }),
      { numRuns: 300 },
    );
  });
});

describe('parseCsvRecords: spreadsheet row numbers', () => {
  it('numbers records as a spreadsheet does: a quoted line break stays on its row, blank rows still count', () => {
    const text = 'h1,h2\r\n1,"two\r\nlines"\r\n\r\n3,x\r\n';
    expect(parseCsvRecords(text)).toEqual([
      { row: 1, fields: ['h1', 'h2'] },
      { row: 2, fields: ['1', 'two\r\nlines'] },
      { row: 4, fields: ['3', 'x'] },
    ]);
  });

  it('reads the synthetic download: a header and 8 rows of 26 columns', () => {
    const text = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('\r\n');
    const records = parseCsvRecords(text);
    expect(records).toHaveLength(9);
    expect(records.every((r) => r.fields.length === 26)).toBe(true);
    expect(records[0]!.fields[0]).toBe('Id');
    expect(records.map((r) => r.row)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
