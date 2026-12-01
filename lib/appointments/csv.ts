// CSV as scheduling systems and spreadsheets write it (RFC 4180): fields separated by commas,
// records by CRLF or LF (a lone CR too), a field in double quotes may hold commas, quotes written
// twice ("") and line breaks. A byte order mark at the start, blank lines and the blank line at the
// end of the file are ignored. Lenient where a file is slightly off, as a spreadsheet would be: a
// quote inside an unquoted field is kept as a character, text after a closing quote is kept, and a
// quote left open at the end of the file closes there. Never throws. Pure.

/** One record and the spreadsheet row it is on (the first row is 1; a line break inside quotes does not start a row). */
export interface CsvRecord {
  row: number;
  fields: string[];
}

/** Every record with its row number, blank records left out (their rows still count). */
export function parseCsvRecords(text: string): CsvRecord[] {
  const out: CsvRecord[] = [];
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let row = 1;
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  /** The current field began with a quote (so it is a field even when empty). */
  let quoted = false;
  /** The current record has a quoted field or a comma: it is not a blank line. */
  let hasContent = false;

  const endField = () => {
    fields.push(field);
    field = '';
    quoted = false;
  };
  const endRecord = () => {
    endField();
    if (hasContent || fields.some((f) => f !== '')) out.push({ row, fields });
    fields = [];
    hasContent = false;
    row += 1;
  };

  while (i < n) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += c;
        i += 1;
      }
      continue;
    }
    if (c === '"') {
      // A quote opens a quoted field only at its start (spaces before it are dropped, as some
      // exporters write `, "x"`); anywhere else it is an ordinary character.
      if (!quoted && field.trim() === '') {
        field = '';
        inQuotes = true;
        quoted = true;
        hasContent = true;
      } else {
        field += c;
      }
      i += 1;
    } else if (c === ',') {
      endField();
      hasContent = true;
      i += 1;
    } else if (c === '\r' || c === '\n') {
      endRecord();
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      // Spaces between a closing quote and the comma are padding, not text.
      if (!(quoted && (c === ' ' || c === '\t'))) field += c;
      i += 1;
    }
  }
  if (inQuotes || quoted || field !== '' || fields.length > 0) endRecord();
  return out;
}

/** The records' fields only. */
export function parseCsv(text: string): string[][] {
  return parseCsvRecords(text).map((r) => r.fields);
}
