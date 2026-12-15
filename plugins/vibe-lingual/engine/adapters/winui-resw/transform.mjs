// winui-resw adapter — the x:Uid transform (KTD-8).
//
// Rewrites display literals into resource keys: the literal leaves the XAML,
// the element gains ONE x:Uid, and each display property becomes an entry
// `<Uid>.<Property>` (attached properties in their bracketed namespace form).
// Every element owns its keys; keys are never shared across elements.
//
// Converted automatically:
//   - whitelist display ATTRIBUTES (removed, with their leading whitespace)
//   - SOLE text content of an element with a known text property
//     (<Button>Save</Button> → <Button x:Uid="…" />, key `<Uid>.Content`)
//
// Staged for a human, the source left untouched (reasons):
//   inline-content    text inside a TextBlock/Span that also holds inline elements
//   property-element  <Button.Content>text</Button.Content>
//   not-sole-content  text beside child elements, outside an inline host
//   no-text-property  sole text in an element with no known text property
//   setter-value      a Setter's Value (a Style has no element to carry x:Uid)
//   bound-uid         the element's x:Uid is a binding
//   uid-collision / uid-invalid / uid-unnameable   from UidRegistry
//
// Idempotent: a converted attribute or text node is gone from the source, so
// the scanner finds no site on the second pass. Pure function, no I/O. Edits
// are spans, so line endings are never touched.

import { scanXamlFileDetailed } from '../../scan-xaml.mjs';

// element → the property its sole text content collapses into (ruling: item 4).
const TEXT_PROPERTY_BY_ELEMENT = {
  TextBlock: 'Text',
  Run: 'Text',
  TextBox: 'Text',
  MenuFlyoutItem: 'Text',
  ToggleMenuFlyoutItem: 'Text',
  Button: 'Content',
  CheckBox: 'Content',
  RadioButton: 'Content',
  ToggleButton: 'Content',
  RepeatButton: 'Content',
  HyperlinkButton: 'Content',
  ComboBoxItem: 'Content',
  ListViewItem: 'Content',
  ListBoxItem: 'Content',
  NavigationViewItem: 'Content',
};

// Text hosts whose children are inlines: text inside them next to other inlines
// is run-level content, not a sole value.
const INLINE_HOSTS = new Set(['TextBlock', 'RichTextBlock', 'Paragraph', 'Span', 'Bold', 'Italic', 'Underline', 'Hyperlink']);

const KEY_NAMESPACES = {
  'AutomationProperties.Name': '[using:Microsoft.UI.Xaml.Automation]',
  'AutomationProperties.HelpText': '[using:Microsoft.UI.Xaml.Automation]',
  'ToolTipService.ToolTip': '[using:Microsoft.UI.Xaml.Controls]',
};

const keyFor = (uid, property) => `${uid}.${KEY_NAMESPACES[property] ?? ''}${property}`;

// The open tag starting at `tagStart`: its end, name span and x:Name.
function tagInfo(text, tagStart) {
  let j = tagStart + 1;
  let quote = null;
  while (j < text.length) {
    const ch = text[j];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') break;
    j += 1;
  }
  const tag = text.slice(tagStart + 1, j);
  const nameMatch = /^\s*([A-Za-z_][\w.:-]*)/.exec(tag);
  const nameEnd = nameMatch ? tagStart + 1 + nameMatch[0].length : tagStart + 1;
  const xName = /\s(?:x:)?Name\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag);
  return { nameEnd, name: xName ? (xName[1] ?? xName[2]) : undefined };
}

// The whole attribute (leading whitespace through closing quote) around a value span.
function attributeRange(text, span) {
  let s = span.start - 1; // the opening quote
  while (s > 0 && /\s/.test(text[s - 1])) s -= 1;
  s -= 1; // '='
  while (s > 0 && /\s/.test(text[s - 1])) s -= 1;
  while (s > 0 && /[\w.:-]/.test(text[s - 1])) s -= 1;
  while (s > 0 && /\s/.test(text[s - 1])) s -= 1;
  return { start: s, end: span.end + 1 };
}

// Transform ONE XAML document. options.registry is a UidRegistry for this file.
// Returns { newText, entries, staged, changed }.
export function transformWinUiSource(text, relPosix, options) {
  const { registry } = options;
  if (!registry) throw new Error('winui-resw transform: registry is required');

  const sites = scanXamlFileDetailed(relPosix, text, { stack: 'winui' });
  const entries = [];
  const staged = [];
  const edits = []; // { start, end, replacement }

  // element key (open-tag offset) -> info; first display value per element.
  const tagStartOf = (site) => {
    if (site.siteType === 'attr') return text.lastIndexOf('<', site.span.start);
    const sole = site.soleContent;
    return sole ? text.lastIndexOf('<', sole.openTagGtIndex) : null;
  };
  const firstValue = new Map();
  for (const s of sites) {
    const k = tagStartOf(s);
    if (k !== null && !firstValue.has(k)) firstValue.set(k, s.text);
  }
  const inserted = new Set();

  const stage = (site, reason) =>
    staged.push({ file: site.file, line: site.line, kind: site.kind, text: site.text, reason });

  for (const site of sites) {
    const tagStart = tagStartOf(site);
    let property;
    let removal = null; // { start, end }

    if (site.siteType === 'attr') {
      if (site.elementName === 'Setter') {
        stage(site, 'setter-value');
        continue;
      }
      property = site.property;
      removal = attributeRange(text, site.span);
    } else {
      const sole = site.soleContent;
      if (site.enclosingElement && site.enclosingElement.includes('.')) {
        stage(site, 'property-element');
        continue;
      }
      if (!sole) {
        stage(site, INLINE_HOSTS.has(site.enclosingElement) ? 'inline-content' : 'not-sole-content');
        continue;
      }
      property = TEXT_PROPERTY_BY_ELEMENT[sole.elementName];
      if (!property || sole.openAttrNames.includes(property)) {
        stage(site, 'no-text-property');
        continue;
      }
      removal = { start: sole.openTagGtIndex, end: sole.closeEndIndex, collapse: true };
    }

    if (site.uid && site.uid.startsWith('{')) {
      stage(site, 'bound-uid');
      continue;
    }

    const info = tagInfo(text, tagStart);
    const res = registry.uidFor(site, { key: tagStart, name: info.name, firstValue: firstValue.get(tagStart) });
    if (res.staged) {
      stage(site, res.staged);
      continue;
    }

    if (!site.uid && !inserted.has(tagStart)) {
      inserted.add(tagStart);
      edits.push({ start: info.nameEnd, end: info.nameEnd, replacement: ` x:Uid="${res.uid}"` });
    }
    edits.push({ start: removal.start, end: removal.end, replacement: removal.collapse ? ' />' : '' });

    // The literal is the value as XAML reads it, whitespace normalized the same way as the scan,
    // so the manifest line reproduces the .resw value (entities stay as written).
    const sliced = text.slice(site.span.start, site.span.end);
    const raw = site.siteType === 'attr' ? sliced.replace(/[\t\r\n]/g, ' ') : sliced.replace(/\s+/g, ' ').trim();
    entries.push({
      key: keyFor(res.uid, property),
      value: site.text,
      literal: site.escaped ? raw.slice(2) : raw,
      file: site.file,
      line: site.line,
      kind: site.kind,
      property,
    });
  }

  if (edits.length === 0) return { newText: text, entries: [], staged, changed: false };

  // Back-to-front so earlier spans stay valid; at one offset the removal goes
  // first, so an insertion at that offset lands after it.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  return { newText: out, entries, staged, changed: true };
}

export default transformWinUiSource;
