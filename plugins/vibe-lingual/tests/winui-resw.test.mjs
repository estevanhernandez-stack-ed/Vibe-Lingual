// The WinUI writer (KTD-8): the .resw merge, the conversion manifest, the extract
// driver, the adapter registration and the CLI. Nothing here touches a fixture in
// place: every run works on a temp copy.

import { mkdtempSync, cpSync, existsSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detect } from '../engine/detect.mjs';
import { scan } from '../engine/scan.mjs';
import { brief } from '../engine/brief.mjs';
import { resolveAdapter } from '../engine/adapters/index.mjs';
import { winuiReswAdapter } from '../engine/adapters/winui-resw/index.mjs';
import { extractWinUi } from '../engine/adapters/winui-resw/extract.mjs';
import { wire } from '../engine/adapters/winui-resw/wire.mjs';
import { emitResw, parseResw, mergeResw } from '../engine/adapters/winui-resw/resw.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WINUI_APP = join(here, 'fixtures', 'winui-app');
const WPF_APP = join(here, 'fixtures', 'wpf-app');
const CLI = join(here, '..', 'engine', 'cli.mjs');

const tmps = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});

function copyApp() {
  const dir = mkdtempSync(join(tmpdir(), 'vl-winui-'));
  tmps.push(dir);
  cpSync(WINUI_APP, dir, { recursive: true });
  return dir;
}

function snapshot(dir) {
  const out = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out[r] = readFileSync(join(dir, r)).toString('base64');
    }
  };
  walk('');
  return out;
}

const inventoryOf = (dir) => scan(dir, detect(dir));

describe('resw.mjs', () => {
  test('emit and parse round-trip, XML-escaped', () => {
    const xml = emitResw([
      { key: 'A.Content', value: 'Save & close' },
      { key: 'B.Text', value: 'a < b > c "q"' },
    ]);
    expect(xml).toContain('<value>Save &amp; close</value>');
    expect(xml).toContain('xml:space="preserve"');
    expect(parseResw(xml)).toEqual([
      { key: 'A.Content', value: 'Save & close' },
      { key: 'B.Text', value: 'a < b > c "q"' },
    ]);
  });

  test('parse decodes numeric entities', () => {
    const xml = '<root><data name="K.Text" xml:space="preserve"><value>Wait&#x2026; &#8230;</value></data></root>';
    expect(parseResw(xml)).toEqual([{ key: 'K.Text', value: 'Wait… …' }]);
  });

  test('merge appends new entries in key order and never touches existing bytes', () => {
    const base = emitResw([{ key: 'Z.Text', value: 'zed' }]);
    const r = mergeResw(base, [
      { key: 'M.Text', value: 'em' },
      { key: 'B.Text', value: 'bee' },
    ]);
    expect(r.added).toBe(2);
    expect(parseResw(r.text).map((e) => e.key)).toEqual(['Z.Text', 'B.Text', 'M.Text']);
    const head = base.slice(0, base.lastIndexOf('</root>'));
    expect(r.text.startsWith(head)).toBe(true);
  });

  test('the same key and value is a no-op', () => {
    const base = emitResw([{ key: 'A.Text', value: 'a' }]);
    const r = mergeResw(base, [{ key: 'A.Text', value: 'a' }]);
    expect(r.added).toBe(0);
    expect(r.text).toBe(base);
  });

  test('a duplicate key with a different value is refused', () => {
    const base = emitResw([{ key: 'A.Text', value: 'a' }]);
    expect(() => mergeResw(base, [{ key: 'A.Text', value: 'other' }])).toThrow(/A\.Text/);
    expect(() => mergeResw(emitResw([]), [{ key: 'N.Text', value: '1' }, { key: 'N.Text', value: '2' }])).toThrow(/N\.Text/);
  });

  test('the same input writes the same bytes', () => {
    const base = emitResw([{ key: 'A.Text', value: 'a' }]);
    const inc = [{ key: 'C.Text', value: 'c' }, { key: 'B.Text', value: 'b' }];
    expect(mergeResw(base, inc).text).toBe(mergeResw(base, [...inc].reverse()).text);
  });

  test('CRLF and a BOM survive; new entries use the file line ending', () => {
    const base = '﻿' + emitResw([{ key: 'A.Text', value: 'a' }]).replace(/\n/g, '\r\n');
    const r = mergeResw(base, [{ key: 'B.Text', value: 'b' }]);
    expect(r.text.startsWith('﻿')).toBe(true);
    expect(r.text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parseResw(r.text).map((e) => e.key)).toEqual(['A.Text', 'B.Text']);
  });
});

describe('extractWinUi', () => {
  test('a real run rewrites XAML, merges the .resw and writes the manifest', () => {
    const dir = copyApp();
    const manifestPath = join(dir, 'out', 'manifest.json');
    const res = extractWinUi(dir, inventoryOf(dir), { manifestPath });
    expect(res.dryRun).toBe(false);
    expect(res.files.filter((f) => f.changed).length).toBeGreaterThan(0);
    expect(res.entries.length).toBeGreaterThan(0);
    expect(res.batchId).toBeTruthy();

    const page = readFileSync(join(dir, 'Views', 'MainPage.xaml'), 'utf8');
    expect(page).toContain('x:Uid=');
    expect(page).not.toContain('Welcome to the fixture.');

    const resw = parseResw(readFileSync(join(dir, 'Strings', 'en-US', 'Resources.resw'), 'utf8'));
    expect(resw.find((e) => e.key === 'MainSave.Content')).toBeTruthy(); // existing kept
    for (const e of res.entries) expect(resw.find((r) => r.key === e.key)?.value).toBe(e.value);

    const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(m.rows).toHaveLength(res.entries.length);
    expect(Object.keys(m.rows[0]).sort()).toEqual(['file', 'key', 'kind', 'line', 'literal', 'property']);
    expect(m.staged.total).toBe(res.staged.length);
    expect(res.manifest.rows).toEqual(m.rows);
  });

  test('every staging reason is counted, grouped by reason', () => {
    const dir = copyApp();
    writeFileSync(
      join(dir, 'Views', 'Staged.xaml'),
      '<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">\n' +
        '  <StackPanel>\n' +
        '    <Button x:Uid="{x:Bind Id}" Content="Bound" />\n' +
        '    <Button><Button.Content>Property text</Button.Content></Button>\n' +
        '    <Style TargetType="Button"><Setter Property="Content" Value="Set value" /></Style>\n' +
        '  </StackPanel>\n' +
        '</UserControl>\n',
    );
    const res = extractWinUi(dir, inventoryOf(dir), { dryRun: true });
    expect(res.staged.length).toBeGreaterThanOrEqual(3);
    const sum = Object.values(res.stagedByReason).reduce((a, b) => a + b, 0);
    expect(sum).toBe(res.staged.length);
    expect(res.manifest.staged.byReason).toEqual(res.stagedByReason);
    expect(res.stagedByReason['bound-uid']).toBeGreaterThan(0);
    expect(res.stagedByReason['setter-value']).toBeGreaterThan(0);
    expect(res.stagedByReason['property-element']).toBeGreaterThan(0);
  });

  test('a second real run changes no file, adds no entry, opens no backup batch', () => {
    const dir = copyApp();
    extractWinUi(dir, inventoryOf(dir), {});
    const after = snapshot(dir);
    const second = extractWinUi(dir, inventoryOf(dir), {});
    expect(second.entries).toEqual([]);
    expect(second.files.filter((f) => f.changed)).toEqual([]);
    expect(second.batchId).toBeNull();
    expect(snapshot(dir)).toEqual(after);
  });

  test('dry run: sources byte-identical, no backup batch, manifest still written', () => {
    const dir = copyApp();
    const before = snapshot(dir);
    const manifestPath = join(dir, '..', `vl-manifest-${Date.now()}.json`);
    tmps.push(manifestPath);
    const res = extractWinUi(dir, inventoryOf(dir), { dryRun: true, manifestPath });
    expect(res.dryRun).toBe(true);
    expect(res.batchId).toBeNull();
    expect(res.entries.length).toBeGreaterThan(0);
    expect(snapshot(dir)).toEqual(before);
    expect(existsSync(join(dir, '.vibe-lingual'))).toBe(false);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).rows.length).toBe(res.entries.length);
  });

  test('a missing .resw is created and recorded for rollback', () => {
    const dir = copyApp();
    rmSync(join(dir, 'Strings'), { recursive: true });
    const res = extractWinUi(dir, inventoryOf(dir), {});
    const p = join(dir, 'Strings', 'en-US', 'Resources.resw');
    expect(existsSync(p)).toBe(true);
    expect(parseResw(readFileSync(p, 'utf8')).length).toBe(res.entries.length);
  });

  test('entities: the .resw holds the decoded text, the manifest the literal as written', () => {
    const dir = copyApp();
    writeFileSync(
      join(dir, 'Views', 'Ent.xaml'),
      '<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">\n  <Button Content="Save &amp; close&#x2026;" />\n</UserControl>\n',
    );
    const res = extractWinUi(dir, inventoryOf(dir), {});
    const row = res.manifest.rows.find((r) => r.file === 'Views/Ent.xaml');
    expect(row.literal).toBe('Save &amp; close&#x2026;');
    const resw = readFileSync(join(dir, 'Strings', 'en-US', 'Resources.resw'), 'utf8');
    expect(resw).toContain('<value>Save &amp; close\u2026</value>');
    expect(parseResw(resw).find((e) => e.key === row.key).value).toBe('Save & close\u2026');
  });

  test('an unknown uid policy throws before any write', () => {
    const dir = copyApp();
    const before = snapshot(dir);
    expect(() => extractWinUi(dir, inventoryOf(dir), { uidPolicy: 'nope' })).toThrow(/Uid policy/);
    expect(snapshot(dir)).toEqual(before);
  });

  test('uidPrefix overrides the default prefix per file', () => {
    const dir = copyApp();
    const res = extractWinUi(dir, inventoryOf(dir), {
      dryRun: true,
      uidPolicy: 'generated',
      uidPrefix: { 'Views/MainPage.xaml': 'Home' },
    });
    const main = res.entries.filter((e) => e.file === 'Views/MainPage.xaml');
    expect(main.length).toBeGreaterThan(0);
    for (const e of main) expect(e.key.startsWith('Home')).toBe(true);
  });

  test('a conflicting value under an existing key refuses the run and writes nothing', () => {
    const dir = copyApp();
    writeFileSync(
      join(dir, 'Views', 'Extra.xaml'),
      '<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">\n  <Button x:Uid="MainSave" Content="Different words" />\n</UserControl>\n',
    );
    const before = snapshot(dir);
    expect(() => extractWinUi(dir, inventoryOf(dir), {})).toThrow(/MainSave\.Content/);
    expect(snapshot(dir)).toEqual(before);
  });
});

describe('adapter', () => {
  test('resolveAdapter picks winui-resw for WinUI and wpf-resx for WPF', () => {
    expect(resolveAdapter(detect(WINUI_APP)).adapter.id).toBe('winui-resw');
    expect(resolveAdapter(detect(WPF_APP)).adapter.id).toBe('wpf-resx');
  });

  test('shape: implemented, matches by stack, guard and parity stand down', () => {
    expect(winuiReswAdapter.implemented).toBe(true);
    expect(winuiReswAdapter.matches({ app: { stack: 'winui' } })).toBe(true);
    expect(winuiReswAdapter.matches({ app: { stack: 'wpf' } })).toBe(false);
    expect(winuiReswAdapter.emitParityTest(['en'])).toMatchObject({ standDown: true });
    expect(winuiReswAdapter.emitGuard(['a.xaml'])).toMatchObject({ standDown: true });
    expect(typeof winuiReswAdapter.emitGuard(['a.xaml']).reason).toBe('string');
    expect(winuiReswAdapter.extractWinUi).toBe(extractWinUi);
  });

  test('wire() with an existing Resources.resw returns no files and a note', () => {
    const w = wire({ detection: detect(WINUI_APP) });
    expect(w.files).toEqual([]);
    expect(w.notes.join(' ')).toMatch(/Resources\.resw/);
  });

  test('wire() without one plans an empty Resources.resw', () => {
    const d = detect(WINUI_APP);
    d.app.winui.reswFiles = [];
    const w = wire({ detection: d });
    expect(w.files).toHaveLength(1);
    expect(w.files[0].path).toBe('Strings/en-US/Resources.resw');
  });
});

describe('brief on a WinUI inventory', () => {
  test('takes the XAML path, not the JS path, and names the winui-resw adapter', () => {
    const md = brief(inventoryOf(WINUI_APP), { date: '2026-12-15' });
    expect(md).toContain('WinUI');
    expect(md).toContain('winui-resw');
    expect(md).not.toContain('Router type');
    expect(md).not.toContain('firebase-admin');
    expect(md).not.toContain('wpf-resx');
    expect(md).not.toContain('declared stub');
  });
});

describe('CLI', () => {
  function run(args, opts = {}) {
    return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts });
  }

  test('extract --dry-run --manifest on the WinUI fixture exits 0 and prints the summary line', () => {
    const dir = copyApp();
    const inv = join(dir, '..', `vl-inv-${Date.now()}.json`);
    const man = join(dir, '..', `vl-man-${Date.now()}.json`);
    tmps.push(inv, man);
    writeFileSync(inv, JSON.stringify(inventoryOf(dir)));
    const before = snapshot(dir);
    const r = run(['extract', dir, '--inventory', inv, '--dry-run', '--manifest', man]);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/\d+ file\(s\) would change, \d+ entrie\(s\), \d+ site\(s\) staged/);
    expect(existsSync(man)).toBe(true);
    expect(snapshot(dir)).toEqual(before);
  });

  test('config supplies uidPolicy, uidPrefix and resw when flags are absent; flags win', () => {
    const dir = copyApp();
    const inv = join(dir, '..', `vl-inv2-${Date.now()}.json`);
    tmps.push(inv);
    writeFileSync(inv, JSON.stringify(inventoryOf(dir)));
    mkdirp(join(dir, '.vibe-lingual'));
    writeFileSync(
      join(dir, '.vibe-lingual', 'config.json'),
      JSON.stringify({ winui: { uidPolicy: 'generated', uidPrefix: { 'Views/MainPage.xaml': 'Home' } } }),
    );
    const r = run(['extract', dir, '--inventory', inv, '--dry-run']);
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.entries.filter((e) => e.file === 'Views/MainPage.xaml').every((e) => e.key.startsWith('Home'))).toBe(true);
    const bad = run(['extract', dir, '--inventory', inv, '--dry-run', '--uid-policy', 'nope']);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/Uid policy/);
  });

  test('a real run then a second run: exit 0 both, the second changes nothing', () => {
    const dir = copyApp();
    const inv = join(dir, '..', `vl-inv3-${Date.now()}.json`);
    tmps.push(inv);
    writeFileSync(inv, JSON.stringify(inventoryOf(dir)));
    expect(run(['extract', dir, '--inventory', inv]).status).toBe(0);
    const after = snapshot(dir);
    const second = run(['extract', dir, '--inventory', inv]);
    expect(second.status).toBe(0);
    expect(second.stderr).toMatch(/0 file\(s\) changed, 0 entrie\(s\)/);
    expect(snapshot(dir)).toEqual(after);
  });

  test('audit stands down on a WinUI inventory', () => {
    const dir = copyApp();
    const inv = join(dir, '..', `vl-inv4-${Date.now()}.json`);
    tmps.push(inv);
    writeFileSync(inv, JSON.stringify(inventoryOf(dir)));
    const r = run(['audit', dir, '--inventory', inv]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/WinUI/);
  });
});

import { mkdirSync } from 'node:fs';
function mkdirp(p) {
  mkdirSync(p, { recursive: true });
}
