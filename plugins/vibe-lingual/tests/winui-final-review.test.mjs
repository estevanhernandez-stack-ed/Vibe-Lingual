// Final-review fixes for the WinUI writer: I1 whitespace, I2 recoverable write failure,
// M2 empty <data>/<value/>, M3 WinUI-only display props, and extract --only.

import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detect } from '../engine/detect.mjs';
import { scan } from '../engine/scan.mjs';
import { scanXamlFileDetailed } from '../engine/scan-xaml.mjs';
import { extractWinUi } from '../engine/adapters/winui-resw/extract.mjs';
import { transformWinUiSource } from '../engine/adapters/winui-resw/transform.mjs';
import { UidRegistry } from '../engine/adapters/winui-resw/uid.mjs';
import { parseResw, mergeResw } from '../engine/adapters/winui-resw/resw.mjs';
import { rollback, listBatches } from '../engine/backup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WINUI_APP = join(here, 'fixtures', 'winui-app');
const CLI = join(here, '..', 'engine', 'cli.mjs');

const tmps = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});
function copyApp() {
  const dir = mkdtempSync(join(tmpdir(), 'vl-final-'));
  tmps.push(dir);
  cpSync(WINUI_APP, dir, { recursive: true });
  return dir;
}
const inventoryOf = (dir) => scan(dir, detect(dir));
const winui = (xaml) => scanXamlFileDetailed('V.xaml', xaml, { stack: 'winui' });

describe('I1: whitespace the way XML reads it', () => {
  const multi =
    '<Grid>\r\n  <TextBlock TextWrapping="Wrap">\r\n            This zip looks like a, b,\r\n            but it isn\'t c.</TextBlock>\r\n</Grid>';

  test('element text spanning lines collapses to one space and trims', () => {
    const s = winui(multi).find((x) => x.siteType === 'text');
    expect(s.text).toBe("This zip looks like a, b, but it isn't c.");
  });

  test('the .resw value and manifest literal are single-spaced too', () => {
    const r = transformWinUiSource(multi, 'V.xaml', { registry: new UidRegistry({ policy: 'generated', prefix: 'V', file: 'V.xaml' }) });
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].value).toBe("This zip looks like a, b, but it isn't c.");
    expect(r.entries[0].literal).toBe("This zip looks like a, b, but it isn't c.");
  });

  test('attribute values map raw tab/CR/LF to a space, keep edges, and decode &#10; after', () => {
    const xaml = '<Button Content="a\tb\r\nc  d" ToolTip=" lead&#10;tail "/>';
    const sites = winui(xaml);
    expect(sites.find((s) => s.attrName === 'Content').text).toBe('a b  c  d');
    expect(sites.find((s) => s.attrName === 'ToolTip').text).toBe(' lead\ntail ');
  });
});

describe('M2: empty <data> never steals the next entry', () => {
  const head = '<?xml version="1.0"?>\n<root>\n';
  test('<value /> and self-closing <data/> read as empty', () => {
    const text = `${head}  <data name="A" xml:space="preserve"><value /></data>\n  <data name="B"/>\n  <data name="C" xml:space="preserve">\n    <value>real</value>\n  </data>\n</root>\n`;
    expect(parseResw(text)).toEqual([
      { key: 'A', value: '' },
      { key: 'B', value: '' },
      { key: 'C', value: 'real' },
    ]);
  });
  test('merging an incoming value for an empty entry conflicts, and C keeps its own value', () => {
    const text = `${head}  <data name="A"><value/></data>\n  <data name="C"><value>real</value></data>\n</root>\n`;
    expect(() => mergeResw(text, [{ key: 'C', value: 'real' }]).added).not.toThrow();
    expect(mergeResw(text, [{ key: 'C', value: 'real' }]).skipped).toBe(1);
    expect(() => mergeResw(text, [{ key: 'A', value: 'x' }])).toThrow();
  });
});

describe('M3: WinUI-only display properties stay out of WPF', () => {
  const xaml = '<Grid><ContentDialog PrimaryButtonText="Install now" CloseButtonText="Cancel it"/><ToggleSwitch OnContent="Switched on" Label="Name here"/></Grid>';
  test('stack winui reads them', () => {
    expect(winui(xaml).map((s) => s.attrName).sort()).toEqual(['CloseButtonText', 'Label', 'OnContent', 'PrimaryButtonText']);
  });
  test('wpf and unspecified stacks do not', () => {
    expect(scanXamlFileDetailed('V.xaml', xaml, { stack: 'wpf' })).toEqual([]);
    expect(scanXamlFileDetailed('V.xaml', xaml, {})).toEqual([]);
  });
});

describe('I2: a write failure leaves a batch rollback can find', () => {
  test('the .resw is written first, the batch commits, rollback restores every file', () => {
    const dir = copyApp();
    const inv = inventoryOf(dir);
    const files = ['Strings/en-US/Resources.resw', 'Views/MainPage.xaml', 'Views/SettingsDialog.xaml'];
    const before = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    let xamlWrites = 0;
    const writeFile = (p, data, enc) => {
      if (/\.xaml$/.test(p)) {
        xamlWrites += 1;
        if (xamlWrites === 2) throw new Error('disk full');
      }
      writeFileSync(p, data, enc);
    };
    let err;
    try {
      extractWinUi(dir, inv, { writeFile });
    } catch (e) {
      err = e;
    }
    expect(err && err.message).toMatch(/disk full/);
    const batches = listBatches(dir);
    expect(batches).toHaveLength(1);
    expect(err.batchId).toBe(batches[0].batchId || batches[0].id);
    expect(readFileSync(join(dir, files[0]), 'utf8')).not.toBe(before[files[0]]); // resw went first
    const r = rollback(dir, err.batchId);
    expect(r.ok).toBe(true);
    for (const f of files) expect(readFileSync(join(dir, f), 'utf8')).toBe(before[f]);
  });
});

describe('extract --only', () => {
  test('only the named file is converted; the .resw and manifest carry only its keys', () => {
    const dir = copyApp();
    const inv = inventoryOf(dir);
    const other = readFileSync(join(dir, 'Views/SettingsDialog.xaml'), 'utf8');
    const res = extractWinUi(dir, inv, { only: ['Views/MainPage.xaml'] });
    expect(res.files.map((f) => f.file)).toEqual(['Views/MainPage.xaml']);
    expect(readFileSync(join(dir, 'Views/SettingsDialog.xaml'), 'utf8')).toBe(other);
    expect(res.manifest.rows.every((r) => r.file === 'Views/MainPage.xaml')).toBe(true);
    expect(res.manifest.staged.items.every((s) => s.file === 'Views/MainPage.xaml')).toBe(true);
    const keys = parseResw(readFileSync(join(dir, 'Strings/en-US/Resources.resw'), 'utf8')).map((e) => e.key);
    for (const e of res.entries) expect(keys).toContain(e.key);
    expect(res.entries.length).toBeGreaterThan(0);
  });
  test('an unknown path throws before any write', () => {
    const dir = copyApp();
    const inv = inventoryOf(dir);
    const before = readFileSync(join(dir, 'Views/MainPage.xaml'), 'utf8');
    expect(() => extractWinUi(dir, inv, { only: ['Views/Nope.xaml'] })).toThrow(/Nope\.xaml/);
    expect(readFileSync(join(dir, 'Views/MainPage.xaml'), 'utf8')).toBe(before);
    expect(listBatches(dir)).toHaveLength(0);
  });
  test('CLI: repeatable --only, exit 2 on unknown, usage mentions it', () => {
    const dir = copyApp();
    const invPath = join(dir, '..', `vl-fr-${Date.now()}.json`);
    tmps.push(invPath);
    writeFileSync(invPath, JSON.stringify(inventoryOf(dir)));
    const run = (a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
    const ok = run(['extract', dir, '--inventory', invPath, '--dry-run', '--only', 'Views/MainPage.xaml', '--only', 'Views/SettingsDialog.xaml']);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).files).toHaveLength(2);
    const one = run(['extract', dir, '--inventory', invPath, '--dry-run', '--only', 'Views/MainPage.xaml']);
    expect(JSON.parse(one.stdout).files.map((f) => f.file)).toEqual(['Views/MainPage.xaml']);
    const bad = run(['extract', dir, '--inventory', invPath, '--only', 'Views/Nope.xaml']);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/Nope\.xaml/);
    expect(run(['--help']).stdout).toMatch(/--only/);
  });
});
