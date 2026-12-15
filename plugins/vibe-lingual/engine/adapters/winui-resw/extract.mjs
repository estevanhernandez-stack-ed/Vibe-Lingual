// winui-resw adapter — extractWinUi(): the write side of the WinUI localize loop.
//
// Runs the transform over every XAML file the inventory names, under the engine's
// reversibility floor (KTD-2): each changed file is backed up into one batch before
// its first write, and the .resw gets new entries appended (never rewritten). Sites
// the transform cannot name are STAGED, counted by reason, and left in place. The
// conversion manifest lists every key the run minted with its literal as written.
//
//   extractWinUi(appRoot, inventory, options)
//     options.uidPolicy     'automationId-first' (default) | 'generated'
//     options.uidPrefix     { '<rel posix file>': 'Prefix' } overrides the default prefix
//     options.resw          the neutral .resw, relative to appRoot (default: from the
//                           inventory, else <project>/Strings/en-US/Resources.resw)
//     options.manifestPath  write the conversion manifest here (also in a dry run)
//     options.dryRun        plan + report; no source, .resw or backup is written
//     options.only          repo-relative posix paths: convert only these inventory files.
//                           An unknown path throws before any read or write.
//     options.writeFile     the write seam (default fs.writeFileSync), for failure tests
//
// Returns { dryRun, files, entries, staged, stagedByReason, manifest, batchId,
//           reswPath, filesChanged, entriesAdded }.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { BackupBatch } from '../../backup.mjs';
import { transformWinUiSource } from './transform.mjs';
import { UidRegistry, defaultPrefix } from './uid.mjs';
import { emitResw, parseResw, mergeResw } from './resw.mjs';

function chooseResw(inventory, options) {
  if (options.resw) return options.resw.replace(/\\/g, '/');
  const winui = (inventory.app && inventory.app.winui) || {};
  const found = Array.isArray(winui.reswFiles) ? winui.reswFiles : [];
  const neutral = found.find((f) => /(^|\/)Strings\/en-US\/Resources\.resw$/i.test(f)) || found.find((f) => /\/en(-[A-Za-z]+)?\/Resources\.resw$/i.test(f));
  if (neutral) return neutral;
  if (found.length > 0) return found[0];
  const csproj = Array.isArray(winui.csprojFiles) && winui.csprojFiles[0];
  const dir = csproj ? posix.dirname(csproj.replace(/\\/g, '/')) : '.';
  return posix.normalize(posix.join(dir, 'Strings', 'en-US', 'Resources.resw'));
}

export function extractWinUi(appRoot, inventory, options = {}) {
  const dryRun = !!options.dryRun;
  const policy = options.uidPolicy || 'automationId-first';
  const prefixes = options.uidPrefix || {};
  new UidRegistry({ policy }); // an unknown policy throws here, before any read or write

  const reswRel = chooseResw(inventory, options);
  const reswAbs = join(appRoot, reswRel);
  const reswExists = existsSync(reswAbs);
  const reswText = reswExists ? readFileSync(reswAbs, 'utf8') : emitResw([]);
  const takenKeys = new Set(parseResw(reswText).map((e) => e.key));

  const writeFile = options.writeFile || writeFileSync;
  const inventoried = [...new Set(inventory.sites.map((s) => s.file))].sort();
  let files = inventoried;
  if (options.only !== undefined && options.only !== null) {
    const only = [...new Set([].concat(options.only).map((p) => String(p).replace(/\\/g, '/')))];
    const unknown = only.filter((p) => !inventoried.includes(p));
    if (unknown.length > 0) {
      throw new Error(`--only: not in the inventory: ${unknown.join(', ')}`);
    }
    files = inventoried.filter((f) => only.includes(f));
  }
  const perFile = [];
  const pending = []; // { rel, newText } to write after the merge is proven
  const allEntries = [];
  const staged = [];

  for (const rel of files) {
    let text;
    try {
      text = readFileSync(join(appRoot, rel), 'utf8');
    } catch {
      perFile.push({ file: rel, changed: false, error: 'unreadable' });
      continue;
    }
    const registry = new UidRegistry({
      policy,
      prefix: prefixes[rel] ?? defaultPrefix(rel),
      existingKeys: takenKeys,
      file: rel,
    });
    const result = transformWinUiSource(text, rel, { registry });
    staged.push(...result.staged);
    if (!result.changed) {
      perFile.push({ file: rel, changed: false, sites: 0, staged: result.staged.length });
      continue;
    }
    for (const e of result.entries) takenKeys.add(e.key);
    allEntries.push(...result.entries);
    pending.push({ rel, newText: result.newText });
    perFile.push({ file: rel, changed: true, sites: result.entries.length, staged: result.staged.length });
  }

  // Prove the merge before any write: a conflicting key throws here and nothing is touched.
  const merged = mergeResw(reswText, allEntries.map((e) => ({ key: e.key, value: e.value })));

  let batchId = null;
  if (!dryRun) {
    const batch = new BackupBatch(appRoot);
    let failure = null;
    try {
      // The .resw first: an extra key is harmless, a converted XAML with no key is not.
      if (allEntries.length > 0 && (merged.added > 0 || !reswExists)) {
        if (reswExists) batch.backupFile(reswRel);
        else batch.recordCreatedCatalog(reswRel);
        mkdirSync(dirname(reswAbs), { recursive: true });
        writeFile(reswAbs, merged.text, 'utf8');
      }
      for (const p of pending) {
        batch.backupFile(p.rel);
        writeFile(join(appRoot, p.rel), p.newText, 'utf8');
      }
    } catch (e) {
      failure = e;
    }
    // Always commit, so --rollback finds every file touched so far, even after a failure.
    const committed = batch.commit({ tool: 'winui-resw extract' });
    batchId = committed ? batch.batchId : null;
    if (failure) {
      failure.batchId = batchId;
      throw failure;
    }
  }

  const stagedByReason = {};
  for (const s of staged) stagedByReason[s.reason] = (stagedByReason[s.reason] || 0) + 1;

  const manifest = {
    schemaVersion: 1,
    dryRun,
    resw: reswRel,
    rows: allEntries.map((e) => ({
      key: e.key,
      literal: e.literal,
      file: e.file,
      line: e.line,
      kind: e.kind,
      property: e.property,
    })),
    staged: { total: staged.length, byReason: stagedByReason, items: staged },
  };
  if (options.manifestPath) {
    mkdirSync(dirname(options.manifestPath), { recursive: true });
    writeFileSync(options.manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  return {
    dryRun,
    files: perFile,
    filesChanged: pending.length,
    entries: allEntries,
    entriesAdded: merged.added,
    staged,
    stagedByReason,
    manifest,
    batchId,
    reswPath: reswRel,
  };
}

export default extractWinUi;
