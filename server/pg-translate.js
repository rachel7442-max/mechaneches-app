// Turns the app's SQL (written for SQLite) into PostgreSQL for Supabase, so the same queries work on both.
// Only the handful of SQLite-isms the app actually uses are translated (see CLAUDE.md "Supabase").

// Tables whose INSERTs should give back the new row's id (like SQLite's lastInsertRowid).
export const ID_TABLES = new Set(['users', 'mechanchos', 'students', 'rooms', 'availability_templates', 'template_slots', 'weeks',
  'week_slots', 'meetings', 'school_years', 'week_publications', 'notes', 'year_archives', 'change_log', 'requests']);

const pad = n => String(n).padStart(2, '0');
const utcNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');           // = SQLite datetime('now')
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** sql + params (positional list, or one object for :name parameters) -> { text, values } for node-postgres. */
export function toPg(sql, params = []) {
  let s = sql
    .replace(/datetime\('now'\)/g, `'${utcNow()}'`)
    .replace(/date\('now',\s*'localtime'\)/g, `'${localToday()}'`)
    .replace(/\bBEGIN IMMEDIATE\b/g, 'BEGIN')
    // SQLite "a IS b" / "a IS NOT b" (null-safe compare) -> PostgreSQL IS [NOT] DISTINCT FROM
    .replace(/\bIS NOT (?!NULL\b|DISTINCT\b|TRUE\b|FALSE\b)/g, 'IS DISTINCT FROM ')
    .replace(/\bIS (?!NOT\b|NULL\b|DISTINCT\b|TRUE\b|FALSE\b)/g, 'IS NOT DISTINCT FROM ')
    // camelCase column names must be quoted, or PostgreSQL turns them into lower case
    .replace(/\bAS ([a-z][a-z0-9]*[A-Z][A-Za-z0-9]*)\b/g, 'AS "$1"');

  const named = params.length === 1 && params[0] && typeof params[0] === 'object' && !Array.isArray(params[0]) && !(params[0] instanceof Uint8Array);
  const values = [];
  const nameIndex = new Map();
  let out = '', i = 0, pos = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') {                          // copy string literals / quoted names unchanged
      let j = i + 1;
      while (j < s.length && !(s[j] === c && s[j + 1] !== c)) j += s[j] === c ? 2 : 1;
      out += s.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '-' && s[i + 1] === '-') { const j = s.indexOf('\n', i); const end = j < 0 ? s.length : j; out += s.slice(i, end); i = end; continue; }
    let ph = null;
    if (c === '?') { values.push(params[pos++]); ph = `$${values.length}`; i++; }
    else if (c === ':' && named && s[i - 1] !== ':' && /[A-Za-z_]/.test(s[i + 1] || '')) {
      const m = /^[A-Za-z_]\w*/.exec(s.slice(i + 1));
      if (!nameIndex.has(m[0])) { values.push(params[0][m[0]]); nameIndex.set(m[0], values.length); }
      ph = `$${nameIndex.get(m[0])}`; i += 1 + m[0].length;
    }
    if (ph) {
      // "? IS NULL": PostgreSQL can't guess the parameter's type there, so name one.
      if (/^\s+IS (NOT )?NULL\b/.test(s.slice(i))) ph += '::text';
      out += ph; continue;
    }
    out += c; i++;
  }
  const ins = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(out);
  if (ins && ID_TABLES.has(ins[1].toLowerCase()) && !/\bRETURNING\b/i.test(out)) out = out.replace(/;\s*$/, '') + ' RETURNING id';
  return { text: out, values: values.map(v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)) };
}
