// WinUI .resw catalog machinery (KTD-8). Pure string work, no I/O.
//
// A .resw is the same XML shape as a .resx. The writer's rules:
//   - an entry is <data name="Key" xml:space="preserve"><value>text</value></data>
//   - new entries are APPENDED before </root>, in ordinal key order; the existing
//     bytes are never rewritten or reordered
//   - the file's line ending and BOM are kept
//   - the same key with the same value is a no-op; the same key with another
//     value is refused, never overwritten

const HEADER = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <resheader name="resmimetype">
    <value>text/microsoft-resx</value>
  </resheader>
  <resheader name="version">
    <value>2.0</value>
  </resheader>
  <resheader name="reader">
    <value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>
  </resheader>
  <resheader name="writer">
    <value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>
  </resheader>
`;

export class ReswConflictError extends Error {
  constructor(conflicts) {
    super(
      `resw: ${conflicts.length} key(s) already hold a different value: ` +
        conflicts.map((c) => c.key).join(', '),
    );
    this.name = 'ReswConflictError';
    this.conflicts = conflicts;
  }
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeXml(s).replace(/"/g, '&quot;');
}

function unescapeXml(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

function dataBlock(entry, eol) {
  return `  <data name="${escapeAttr(entry.key)}" xml:space="preserve">${eol}    <value>${escapeXml(entry.value)}</value>${eol}  </data>${eol}`;
}

// A whole new .resw: the standard header, then the entries in key order.
export function emitResw(entries, eol = '\n') {
  const head = HEADER.replace(/\n/g, eol);
  return `${head}${[...entries].sort(byKey).map((e) => dataBlock(e, eol)).join('')}</root>${eol}`;
}

// The data entries of a .resw → [{ key, value }], in file order. Forgiving: anything
// not shaped <data name="..."><value>...</value> is skipped.
export function parseResw(text) {
  const entries = [];
  // One <data> element at a time: self-closing, or up to its own </data>. An empty or
  // self-closing <value/> reads as "" and never reaches into the next entry.
  const re = /<data\s+name="([^"]+)"([^>]*?)(\/>|>([\s\S]*?)<\/data>)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const body = m[4] === undefined ? '' : m[4];
    const v = /<value>([\s\S]*?)<\/value>/.exec(body);
    entries.push({ key: unescapeXml(m[1]), value: v ? unescapeXml(v[1]) : '' });
  }
  return entries;
}

// Merge `incoming` into the .resw text. Returns { text, added, skipped }.
// Throws ReswConflictError (nothing merged) when a key meets a different value,
// whether in the file or inside `incoming`.
export function mergeResw(text, incoming) {
  const have = new Map(parseResw(text).map((e) => [e.key, e.value]));
  const fresh = new Map();
  const conflicts = [];
  let skipped = 0;
  for (const e of incoming) {
    if (have.has(e.key)) {
      if (have.get(e.key) === e.value) skipped += 1;
      else conflicts.push({ key: e.key, existing: have.get(e.key), incoming: e.value });
    } else if (fresh.has(e.key)) {
      if (fresh.get(e.key) !== e.value) conflicts.push({ key: e.key, existing: fresh.get(e.key), incoming: e.value });
    } else fresh.set(e.key, e.value);
  }
  if (conflicts.length > 0) throw new ReswConflictError(conflicts);
  if (fresh.size === 0) return { text, added: 0, skipped };

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const close = text.lastIndexOf('</root>');
  if (close === -1) throw new Error('resw: no </root> in the existing catalog');
  const lineStart = text.lastIndexOf('\n', close) + 1;
  const onOwnLine = /^[ \t]*$/.test(text.slice(lineStart, close));
  const at = onOwnLine ? lineStart : close;
  const block = [...fresh].map(([key, value]) => ({ key, value })).sort(byKey).map((e) => dataBlock(e, eol)).join('');
  const lead = onOwnLine ? '' : eol;
  return { text: text.slice(0, at) + lead + block + text.slice(at), added: fresh.size, skipped };
}
