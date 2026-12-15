// vibe-lingual engine — XAML string-site scan (WPF stack, 2026-09-05).
//
// Pure read. Walks a WPF app's .xaml files with a small hand-rolled tokenizer
// (elements, attributes, text nodes, comments, CDATA, entities — XML is regular
// enough that this is honest where regex-over-JSX was not) and emits user-facing
// string sites in the SAME inventory shape scan.mjs produces, so the brief and
// every downstream consumer read one format.
//
// Classification is a WHITELIST of display properties (the KTD-4 lesson applied
// to a new markup language — the scanner owns attribute detection, and a
// blacklist can never keep up with XAML's property space):
//   xaml-text   — element text; Text/Content/Header/Title/Caption/Description
//                 attrs; Setter Value for a display Property; property-element
//                 syntax (<Button.Content>…</Button.Content>)
//   title       — ToolTip / ToolTipService.ToolTip (same semantic as HTML title)
//   placeholder — PlaceholderText / Watermark
//   aria-label  — AutomationProperties.Name / .HelpText (the accessible name)
//
// Structural exclusions are what the scanner refuses to see at all:
//   - markup-extension values ({Binding …}, {DynamicResource …}, {x:Static …}) —
//     machinery, no copy. The XAML `{}` escape prefix marks a literal brace
//     string; it is stripped and the remainder treated as copy.
//   - generated *.g.xaml, bin/, obj/, and the usual non-source dirs.
//   - everything the shared text gates reject (no letters, identifier/CSS-token
//     shapes, the short-fragment floor for xaml-text).
//
// 2026-09-06 (wpf-resx adapter): the tokenizer now records SPANS. The detailed
// layer (`scanXamlFileDetailed`) returns each site with the exact byte range of
// its attribute value or text node — the wpf-resx transform rewrites through
// those spans, so the scanner and the codemod can never disagree about what a
// site is. `scanXaml` derives the schema-clean inventory from the same pass; the
// persisted shape is unchanged.
//
// No mutation, no network. A file that fails to read is skipped; the tokenizer
// itself is forgiving (unclosed constructs consume to end-of-file, never throw).

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, sep, basename } from 'node:path';
import { isUserFacingText, hasLetter, suggestedKey, siteConfidence } from './text-heuristics.mjs';

// ---------------------------------------------------------------------------
// file discovery
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build', 'packages', '.vs', 'out']);
const GENERATED_XAML_RE = /\.g\.xaml$/i;

function toPosix(p) {
  return p.split(sep).join('/');
}

function walkXamlFiles(dir, root, acc) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walkXamlFiles(full, root, acc);
    } else if (entry.isFile() && /\.xaml$/i.test(entry.name) && !GENERATED_XAML_RE.test(entry.name)) {
      acc.push(full);
    }
  }
}

export function listXamlFiles(root) {
  const acc = [];
  if (existsSync(root)) {
    try {
      if (statSync(root).isDirectory()) walkXamlFiles(root, root, acc);
    } catch {
      /* unreadable root → empty inventory */
    }
  }
  return acc.sort();
}

// ---------------------------------------------------------------------------
// display-property whitelist → kind
// ---------------------------------------------------------------------------

// WinUI display properties (KTD-8, 2026-12-15). Added only when the stack is winui, so the
// WPF inventory stays what it was before the WinUI stack existed.
const WINUI_ATTR_KIND = {
  PrimaryButtonText: 'xaml-text',
  SecondaryButtonText: 'xaml-text',
  CloseButtonText: 'xaml-text',
  OnContent: 'xaml-text',
  OffContent: 'xaml-text',
  Label: 'xaml-text',
};

const ATTR_KIND = {
  Text: 'xaml-text',
  Content: 'xaml-text',
  Header: 'xaml-text',
  // `Heading` is the display property of the near-universal first-party "page header"
  // control pattern (RoRoRo's PageHeader Heading="History"); it reads like Header and
  // holds the same kind of copy. Added 2026-09-06 from the RoRoRo extraction dogfood,
  // where 9 page headings sat just outside the whitelist.
  Heading: 'xaml-text',
  Title: 'xaml-text',
  Caption: 'xaml-text',
  Description: 'xaml-text',
  ToolTip: 'title',
  'ToolTipService.ToolTip': 'title',
  PlaceholderText: 'placeholder',
  Watermark: 'placeholder',
  'AutomationProperties.Name': 'aria-label',
  'AutomationProperties.HelpText': 'aria-label',
};

// For property-element syntax (<Button.Content>text</…>) and Setter Property
// values: the property name (last dotted segment for property elements) looked
// up against the same whitelist.
function kindForProperty(propName, winuiStack = false) {
  if (!propName) return null;
  const table = winuiStack ? { ...ATTR_KIND, ...WINUI_ATTR_KIND } : ATTR_KIND;
  if (Object.prototype.hasOwnProperty.call(table, propName)) return table[propName];
  const last = propName.split('.').pop();
  return Object.prototype.hasOwnProperty.call(table, last) ? table[last] : null;
}

// Value-typed elements whose text content is a parsed VALUE, never copy — a
// <FontFamily> holds a font stack, a <Color> a hex triplet, a <Thickness> a
// margin. Letters and commas get them past the generic gates (the RoRoRo
// dogfood staged two brand font stacks), so they are excluded by name.
const VALUE_ELEMENTS = new Set([
  'Boolean', // x:Boolean, x:Double, x:Int32 ...: parsed values ("True", "NaN"), not copy
  'Double',
  'Int32',
  'Int64',
  'Single',
  'FontFamily',
  'Color',
  'SolidColorBrush',
  'Thickness',
  'CornerRadius',
  'GridLength',
  'Duration',
  'Geometry',
  'PathGeometry',
]);

// A markup-extension value ({Binding …} etc.) carries no copy. The `{}` prefix
// is XAML's escape for a literal string starting with '{': strip it, keep the rest.
function literalAttrValue(raw) {
  if (raw.startsWith('{}')) return raw.slice(2);
  if (raw.startsWith('{')) return null; // markup extension — machinery
  return raw;
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return Object.prototype.hasOwnProperty.call(XML_ENTITIES, body) ? XML_ENTITIES[body] : m;
  });
}

// ---------------------------------------------------------------------------
// the tokenizer — one forward pass, tracking line numbers, spans, and an
// element stack. Produces DETAILED sites; scanXaml strips them to the
// schema-clean inventory shape.
// ---------------------------------------------------------------------------

const ATTR_RE = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

// options.stack === 'winui': a display property holds copy by construction, so the
// JS-shaped gates (ALL_CAPS and path look like identifiers, a 1-2 char token looks
// like a split fragment) are skipped: any literal with a letter is a site. That is
// the definition 626's own XAML fence counts. WPF keeps the shared gates.
// The WinUI gate: a letter, and for element text still not a 1-2 char token ("or"
// between two inlines is a split fragment, not a label). Attributes have no floor:
// Content="SP" is a label.
function isWinUiCopy(value, extra) {
  if (!hasLetter(value)) return false;
  const isAttr = extra && extra.siteType === 'attr';
  return isAttr || /\s/.test(value) || value.length > 2;
}

// The value XAML hands the control (winui). Text nodes: whitespace runs collapse to one space
// and the ends trim. Attributes: raw tab/CR/LF each become a space BEFORE entity decoding (XML
// attribute-value normalization, so &#10; stays a newline), and the ends are kept.
export function normalizeWinUiValue(raw, siteType) {
  if (siteType === 'attr') return decodeEntities(raw.replace(/[\t\r\n]/g, ' '));
  return decodeEntities(raw.replace(/\s+/g, ' ').trim());
}

export function scanXamlFileDetailed(relPosix, text, options = {}) {
  const keepLabels = options.stack === 'winui';
  const namespace = basename(relPosix).replace(/\.xaml$/i, '');
  const sites = [];
  const stack = []; // open element names (local name, xmlns prefix stripped)
  // Parallel to `stack`: each open element's identity ({ uid, automationId }),
  // so a site can name the element it belongs to (WinUI x:Uid writer).
  const identityStack = [];
  let dataTemplateDepth = 0;
  let i = 0;
  let line = 1;
  const n = text.length;

  // Tracks the most recently OPENED element so a text node can know whether it
  // is the element's sole content (open tag → text → matching close, nothing
  // between). Any other construct in between clears it.
  let lastOpen = null; // { name, gtIndex, contentStart, attrNames, pendingSite }

  const advance = (to) => {
    for (; i < to; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  };

  const makeSite = (kind, raw, atLine, extra) => {
    const value = keepLabels ? normalizeWinUiValue(raw, extra && extra.siteType) : decodeEntities(raw).trim();
    if (keepLabels ? !isWinUiCopy(value, extra) : !isUserFacingText(value, kind)) return null;
    const site = {
      file: relPosix,
      line: atLine,
      kind,
      text: value,
      suggestedNamespace: namespace,
      suggestedKey: suggestedKey(value),
      confidence: siteConfidence(kind, value),
      structuralIntl: false,
      ...extra,
    };
    sites.push(site);
    return site;
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt === -1) {
      break; // trailing text outside any element is not display copy
    }

    // ----- text node between tags -----
    if (lt > i) {
      const raw = text.slice(i, lt);
      const textLine = line;
      const textStart = i;
      if (raw.trim()) {
        // property-element syntax: text directly inside <X.Property> takes that
        // property's kind; otherwise any element text is xaml-text — unless the
        // enclosing element is a value type (font stacks, colors: not copy).
        const enclosing = stack.length ? stack[stack.length - 1] : null;
        if (enclosing && VALUE_ELEMENTS.has(enclosing)) {
          advance(lt);
          continue;
        }
        const propKind = enclosing && enclosing.includes('.') ? kindForProperty(enclosing, keepLabels) : null;
        // Identity: a property element (<Button.Content>) names its owner, the
        // element one level up; plain element text belongs to the element itself.
        const isPropElement = !!(enclosing && enclosing.includes('.'));
        const owner = isPropElement ? stack.length - 2 : stack.length - 1;
        const ownerIdentity = owner >= 0 ? identityStack[owner] : null;
        const site = makeSite(propKind || 'xaml-text', raw, textLine, {
          siteType: 'text',
          span: { start: textStart, end: lt },
          enclosingElement: enclosing,
          uid: ownerIdentity ? ownerIdentity.uid : null,
          automationId: ownerIdentity ? ownerIdentity.automationId : null,
          inDataTemplate: dataTemplateDepth > 0,
          elementName: owner >= 0 ? stack[owner] : null,
          property: isPropElement ? enclosing.split('.').pop() : null,
        });
        // Sole-content candidacy: the text starts exactly where the last opened
        // element's content starts. Confirmed when the very next construct is
        // that element's close tag.
        if (site && lastOpen && lastOpen.contentStart === textStart) {
          lastOpen.pendingSite = site;
        }
      } else if (lastOpen && lastOpen.contentStart === textStart) {
        // whitespace-only content keeps the candidacy window open for nothing —
        // there is no site to enrich; clear it.
        lastOpen = null;
      }
      advance(lt);
    }

    // ----- comment / CDATA / processing instruction / doctype -----
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      lastOpen = null;
      advance(end === -1 ? n : end + 3);
      continue;
    }
    if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      lastOpen = null;
      advance(end === -1 ? n : end + 3);
      continue;
    }
    if (text.startsWith('<?', i) || text.startsWith('<!', i)) {
      const end = text.indexOf('>', i);
      lastOpen = null;
      advance(end === -1 ? n : end + 1);
      continue;
    }

    // ----- closing tag -----
    if (text.startsWith('</', i)) {
      const end = text.indexOf('>', i);
      const closeEnd = end === -1 ? n : end + 1;
      // Sole-content confirmation: this close immediately follows the candidate
      // text node of the element it closes.
      if (lastOpen && lastOpen.pendingSite && lastOpen.pendingSite.span.end === i) {
        lastOpen.pendingSite.soleContent = {
          elementName: lastOpen.name,
          openTagGtIndex: lastOpen.gtIndex,
          closeEndIndex: closeEnd,
          openAttrNames: lastOpen.attrNames,
        };
      }
      lastOpen = null;
      if (stack.length) {
        if (stack.pop() === 'DataTemplate') dataTemplateDepth -= 1;
        identityStack.pop();
      }
      advance(closeEnd);
      continue;
    }

    // ----- element tag: consume to the matching '>' respecting quotes -----
    let j = i + 1;
    let quote = null;
    while (j < n) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    const tagStart = i;
    const tag = text.slice(i + 1, j); // without < >
    const tagLine = line;
    const selfClosing = /\/\s*$/.test(tag);
    const nameMatch = /^\s*([A-Za-z_][\w.:-]*)/.exec(tag);
    const rawName = nameMatch ? nameMatch[1] : '';
    const localName = rawName.includes(':') ? rawName.slice(rawName.indexOf(':') + 1) : rawName;

    // Setter is special: the display-ness lives in Property=, the copy in Value=.
    let setterProperty = null;
    const attrs = [];
    ATTR_RE.lastIndex = 0;
    let am;
    while ((am = ATTR_RE.exec(tag)) !== null) {
      const attrName = am[1];
      const attrValue = am[3] != null ? am[3] : am[4];
      // Span of the raw value INSIDE its quotes, in whole-file coordinates:
      // am.index is the attr name's offset within `tag`; the value starts after
      // the opening quote of the quoted group.
      const quoted = am[2];
      const valueOffsetInMatch = am[0].length - quoted.length + 1; // past the opening quote
      const valueStart = tagStart + 1 + am.index + valueOffsetInMatch;
      const localAttr = attrName.includes(':') && !attrName.startsWith('AutomationProperties')
        ? attrName.slice(attrName.indexOf(':') + 1)
        : attrName;
      attrs.push({
        name: localAttr,
        rawName: attrName,
        value: attrValue,
        span: { start: valueStart, end: valueStart + attrValue.length },
      });
      if (localName === 'Setter' && localAttr === 'Property') setterProperty = attrValue;
    }

    // The element's own identity, shared by every site on its attributes.
    const uidAttr = attrs.find((a) => /(^|:)Uid$/.test(a.rawName));
    const idAttr = attrs.find((a) => a.rawName === 'AutomationProperties.AutomationId');
    const idLiteral = idAttr ? literalAttrValue(idAttr.value) : null;
    const identity = {
      uid: uidAttr ? uidAttr.value : null,
      automationId: idLiteral == null ? null : decodeEntities(idLiteral),
    };

    for (const attr of attrs) {
      let kind = null;
      if (localName === 'Setter') {
        if (attr.name !== 'Value') continue;
        kind = kindForProperty(setterProperty, keepLabels);
      } else {
        kind = Object.prototype.hasOwnProperty.call(ATTR_KIND, attr.name) ? ATTR_KIND[attr.name] : null;
        if (!kind && keepLabels && Object.prototype.hasOwnProperty.call(WINUI_ATTR_KIND, attr.name)) kind = WINUI_ATTR_KIND[attr.name];
      }
      if (!kind) continue;
      const literal = literalAttrValue(attr.value);
      if (literal == null) continue; // {Binding …} and friends — machinery
      makeSite(kind, literal, tagLine, {
        siteType: 'attr',
        attrName: attr.rawName,
        elementName: localName,
        span: attr.span, // raw value incl. any '{}' escape prefix
        escaped: attr.value.startsWith('{}'),
        uid: identity.uid,
        automationId: identity.automationId,
        inDataTemplate: dataTemplateDepth > 0,
        property: localName === 'Setter' ? setterProperty : attr.rawName,
      });
    }

    if (!selfClosing && localName) {
      stack.push(localName);
      identityStack.push(identity);
      if (localName === 'DataTemplate') dataTemplateDepth += 1;
      lastOpen = {
        name: localName,
        gtIndex: j === n ? n - 1 : j,
        contentStart: j === n ? n : j + 1,
        attrNames: attrs.map((a) => a.name),
        pendingSite: null,
      };
    } else {
      lastOpen = null;
    }
    advance(j === n ? n : j + 1);
  }

  return sites;
}

// The schema-clean shape scanXaml persists: detailed span/structure fields
// stripped (the inventory schema is additionalProperties:false by design).
function scanXamlFile(relPosix, text, sites, options) {
  for (const s of scanXamlFileDetailed(relPosix, text, options)) {
    sites.push({
      file: s.file,
      line: s.line,
      kind: s.kind,
      text: s.text,
      suggestedNamespace: s.suggestedNamespace,
      suggestedKey: s.suggestedKey,
      confidence: s.confidence,
      structuralIntl: false,
    });
  }
}

// ---------------------------------------------------------------------------
// top-level — same inventory shape as scan.mjs, WPF kinds layered onto the JS
// kind keys (title/placeholder/aria-label are shared semantics; xaml-text is the
// one honest addition).
// ---------------------------------------------------------------------------

const JS_KINDS = ['jsx-text', 'placeholder', 'aria-label', 'title', 'alt', 'toast', 'date-intl'];

export function scanXaml(root, detection) {
  const files = listXamlFiles(root);
  const sites = [];
  let parseErrors = 0;

  for (const abs of files) {
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      parseErrors += 1;
      continue;
    }
    scanXamlFile(toPosix(relative(root, abs)), text, sites, { stack: detection && detection.app ? detection.app.stack : undefined });
  }

  const countsByKind = Object.fromEntries(JS_KINDS.map((k) => [k, 0]));
  countsByKind['xaml-text'] = 0;
  for (const s of sites) {
    countsByKind[s.kind] = (countsByKind[s.kind] || 0) + 1;
  }

  const byFile = new Map();
  for (const s of sites) {
    byFile.set(s.file, (byFile.get(s.file) || 0) + 1);
  }
  const componentsByDensity = [...byFile.entries()]
    .map(([file, count]) => ({ file, count }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));

  const det = detection || { app: { root }, existingI18n: { lib: null, languageList: null, localePref: null } };

  const inventory = {
    schemaVersion: 1,
    app: det.app,
    existingI18n: det.existingI18n,
    sites,
    countsByKind,
    componentsByDensity,
  };

  Object.defineProperty(inventory, '_meta', {
    value: {
      filesScanned: files.length,
      parseErrors,
      ignoreSources: ['built-in wpf defaults (bin/obj/*.g.xaml)'],
      ignorePatternCount: SKIP_DIRS.size + 1,
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });

  return inventory;
}

export default scanXaml;
