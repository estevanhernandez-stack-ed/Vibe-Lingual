// winui-resw adapter — the third implemented adapter behind the M5 seam (KTD-8).
//
// WinUI localizes through x:Uid and Strings/<language>/Resources.resw. The adapter
// maps the contract onto that world:
//   wire()          → an empty neutral .resw when the project has none, plus notes
//   transform       → transformWinUiSource: span-precise XAML codemod (display
//                     attributes and sole text move under one x:Uid per element;
//                     everything else is STAGED, never guessed)
//   extractWinUi    → the write-side driver (backup batch, .resw merge, manifest)
//   emitParityTest  → stands down by design: 626 owns the per-language catalog
//                     fences for its own .resw
//   emitGuard       → stands down by design: the same, for display literals in XAML
//
// CONTRACT DEVIATION, DECLARED: as with wpf-resx, `transform` is a
// (text, path, options) -> result function, not a jscodeshift module. See
// adapter.contract.md.

import { wire } from './wire.mjs';
import { transformWinUiSource } from './transform.mjs';
import { extractWinUi } from './extract.mjs';

const REASON =
  'winui-resw stands down: the repo owns its own per-language catalog and literal fences (KTD-8), so vibe-lingual emits neither.';

export const winuiReswAdapter = {
  id: 'winui-resw',
  implemented: true,
  framework: 'winui-resw',

  // The detect arm said WinUI. Pure predicate, no I/O.
  matches(detection) {
    return !!(detection && detection.app && detection.app.stack === 'winui');
  },

  wire(ctx) {
    return wire(ctx);
  },

  transform: transformWinUiSource,
  transformSource: transformWinUiSource,

  extractWinUi,

  emitParityTest() {
    return { standDown: true, reason: REASON };
  },

  emitGuard() {
    return { standDown: true, reason: REASON };
  },

  capabilities: { ssr: false, cookieLocale: false, dateFormatter: false, dualLocale: false },
};

export default winuiReswAdapter;
