// winui-resw adapter — wire(): the wiring plan for a WinUI app.
//
// WinUI needs no culture bootstrap and no designer class: x:Uid keys resolve by
// name from Strings/<language>/Resources.resw. So the plan is small: one empty
// neutral catalog when the project has none, plus notes. An existing catalog is
// never replaced.

import { posix } from 'node:path';
import { emitResw } from './resw.mjs';

export function wire(ctx = {}) {
  const winui = ctx.detection && ctx.detection.app && ctx.detection.app.winui;
  const existing = winui && Array.isArray(winui.reswFiles) ? winui.reswFiles : [];
  const sourceLocale = ctx.sourceLocale || 'en-US';

  const notes = [
    'x:Uid keys resolve by name from Strings/<language>/Resources.resw at load. There is no designer class and no startup culture line.',
    'A new language is a new Strings/<language>/Resources.resw with the same keys; the satellite catalogs are plain copies for the translator.',
    'The package manifest declares a language ONLY when the UI genuinely ships it.',
  ];

  if (existing.length > 0) {
    notes.unshift(`Resources.resw already exists (${existing.join(', ')}); wire() leaves it as it is.`);
    return { files: [], patches: [], notes };
  }

  const csproj = winui && winui.csprojFiles && winui.csprojFiles[0];
  const projectDir = csproj ? posix.dirname(csproj.replace(/\\/g, '/')) : '.';
  const path = posix.normalize(posix.join(projectDir, 'Strings', sourceLocale, 'Resources.resw'));
  return { files: [{ path, contents: emitResw([]) }], patches: [], notes };
}

export default wire;
