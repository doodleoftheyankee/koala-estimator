// Splits a migration into parts small enough to paste into Supabase's SQL Editor (or send through
// its apply_migration tool) one at a time, cutting only between statements: never inside a statement,
// a string, a $$ body, a quoted name or a comment. A statement goes with the comments just before it;
// only a statement too big to share a part with its comments is cut from them (the comments end the
// part before). The parts, run in order, are the file itself: put back together they are the same
// bytes (checked here).
//
// Usage: node scripts/split-migration.mjs <migration.sql> <out-dir> [max-bytes, default 24000]
// Writes <out-dir>/part_1.sql, part_2.sql, ... (and removes older part_N.sql there) and prints each
// part's lines in the file, size and md5. Stops (exit 1) if one statement alone is over the limit.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [file, outDir, maxArg] = process.argv.slice(2);
if (!file || !outDir) {
  console.error('Usage: node scripts/split-migration.mjs <migration.sql> <out-dir> [max-bytes]');
  process.exit(2);
}
const max = Number(maxArg ?? 24000);
const src = readFileSync(file);
const text = src.toString('utf8');

// Every top-level statement, walking the SQL the way Postgres reads it: lead, where the text before it
// starts (the end of the statement before: its comments come first); code, the start of the line its
// first word is on; end, just past its ";" and the rest of that line when that is only spaces or a
// comment.
function statements(sql) {
  const found = [];
  const n = sql.length;
  let lead = 0;
  let code = null;
  let i = 0;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (c === '/' && next === '*') {
      // Block comments nest in Postgres.
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') { depth++; i += 2; }
        else if (sql[i] === '*' && sql[i + 1] === '/') { depth--; i += 2; }
        else i++;
      }
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (code === null) code = Math.max(lead, sql.lastIndexOf('\n', i - 1) + 1);
    if (c === "'") {
      // A string; '' is a quote inside it. An E'...' string also takes \' (backslash escapes).
      const escaped = i > 0 && /[eE]/.test(sql[i - 1]) && (i < 2 || !/[A-Za-z0-9_$]/.test(sql[i - 2]));
      i++;
      while (i < n) {
        if (escaped && sql[i] === '\\') { i += 2; continue; }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
    } else if (c === '"') {
      i++;
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
    } else if (c === '$' && (i === 0 || !/[A-Za-z0-9_$]/.test(sql[i - 1]))) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64));
      if (m) {
        const close = sql.indexOf(m[0], i + m[0].length);
        if (close === -1) throw new Error(`a ${m[0]} body that never closes, at byte ${i}`);
        i = close + m[0].length;
      } else i++;
    } else if (c === ';') {
      const nl = sql.indexOf('\n', i);
      const rest = nl === -1 ? sql.slice(i + 1) : sql.slice(i + 1, nl);
      i = /^\s*(--.*)?$/.test(rest) ? (nl === -1 ? n : nl + 1) : i + 1;
      found.push({ lead, code, end: i });
      lead = i;
      code = null;
    } else i++;
  }
  if (code !== null) throw new Error('the file ends inside a statement (no ";")');
  return found;
}

const bytes = (a, b) => Buffer.byteLength(text.slice(a, b), 'utf8');
const fits = (a, b) => bytes(a, b) <= max;
const stmts = statements(text);
const parts = [];
let start = 0;
const cut = (at) => { if (at > start) { parts.push(text.slice(start, at)); start = at; } };
for (const s of stmts) {
  if (fits(start, s.end)) continue;
  if (fits(s.lead, s.end)) { cut(s.lead); continue; }
  // The statement and its comments are too big for one part: the comments end the part before.
  if (!fits(s.code, s.end)) {
    const line = text.slice(0, s.code).split('\n').length;
    console.error(`The statement on line ${line} alone is ${bytes(s.code, s.end)} bytes, over ${max}: not cut.`);
    process.exit(1);
  }
  if (!fits(start, s.code)) cut(s.lead);
  cut(s.code);
}
// What follows the last statement (spaces, a comment) goes with it, or on its own if that is too big.
const lastEnd = stmts.length ? stmts[stmts.length - 1].end : 0;
if (!fits(start, text.length)) cut(lastEnd);
cut(text.length);
if (Buffer.compare(Buffer.from(parts.join(''), 'utf8'), src) !== 0 || parts.some((p) => Buffer.byteLength(p, 'utf8') > max)) {
  console.error('The parts put back together are not the file, or one is too big: nothing written.');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (/^part_\d+\.sql$/.test(f)) rmSync(path.join(outDir, f));
const md5 = (b) => createHash('md5').update(b).digest('hex');
console.log(`${path.basename(file)}: ${src.length} bytes, md5 ${md5(src)}, ${stmts.length} statements, ${parts.length} parts of at most ${max} bytes`);
let at = 0;
parts.forEach((p, k) => {
  const first = text.slice(0, at).split('\n').length;
  const last = text.slice(0, at + p.length).replace(/\n$/, '').split('\n').length;
  const name = `part_${k + 1}.sql`;
  writeFileSync(path.join(outDir, name), p);
  console.log(`  ${name}: lines ${first}-${last}, ${Buffer.byteLength(p, 'utf8')} bytes, md5 ${md5(Buffer.from(p, 'utf8'))}`);
  at += p.length;
});
