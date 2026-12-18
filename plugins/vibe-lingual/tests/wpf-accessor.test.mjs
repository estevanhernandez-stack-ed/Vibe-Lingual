// The WPF writer's output must compile. {x:Static loc:Strings.Key} needs a public
// class named Strings, and nothing made one: a real run on RoRoRo went from 0 build
// errors to 29. The writer now emits that class next to the catalog.
//
// These tests pin the contract of that file. The proof that it compiles and that the
// strings resolve is the real-app run recorded in docs/dogfood.

import { mkdtempSync, mkdirSync, cpSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detect } from '../engine/detect.mjs';
import { scan } from '../engine/scan.mjs';
import { rollback } from '../engine/backup.mjs';
import { wpfResxAdapter } from '../engine/adapters/wpf-resx/index.mjs';
import { parseResx } from '../engine/adapters/wpf-resx/resx.mjs';
import {
  emitAccessor,
  partitionAccessorKeys,
  isGeneratedAccessor,
  ACCESSOR_MARKER,
} from '../engine/adapters/wpf-resx/accessor.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WPF_APP = join(here, 'fixtures', 'wpf-app');
const CLI = join(here, '..', 'engine', 'cli.mjs');
const OPTIONS = { clrNamespace: 'FixtureApp.Properties' };

function withFixture(run) {
  const tmp = mkdtempSync(join(tmpdir(), 'wpf-accessor-'));
  try {
    cpSync(WPF_APP, tmp, { recursive: true });
    return run(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Every key a XAML file under `dir` references through x:Static.
function referencedKeys(dir) {
  const keys = new Set();
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.vibe-lingual' || e.name === 'obj' || e.name === 'bin') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.xaml')) {
        for (const m of readFileSync(p, 'utf8').matchAll(/\{x:Static loc:Strings\.([A-Za-z0-9_]+)\}/g)) keys.add(m[1]);
      }
    }
  };
  walk(dir);
  return keys;
}

function memberNames(source) {
  return new Set([...source.matchAll(/public static string ([A-Za-z0-9_]+) \{ get/g)].map((m) => m[1]));
}

describe('wpf-resx accessor: the emitted class', () => {
  test('one public static member per key, in key order, in the namespace the XAML names', () => {
    const { contents, members, skipped } = emitAccessor(['Main_Save', 'About_Title'], OPTIONS);
    expect(contents.startsWith(ACCESSOR_MARKER)).toBe(true);
    expect(contents).toContain('namespace FixtureApp.Properties\n{');
    expect(contents).toContain('public static class Strings');
    expect(contents).toContain('new ResourceManager("FixtureApp.Properties.Strings", typeof(Strings).Assembly)');
    expect(members).toEqual(['About_Title', 'Main_Save']);
    expect(contents.indexOf('About_Title {')).toBeLessThan(contents.indexOf('Main_Save {'));
    expect(skipped).toEqual([]);
  });

  test('the same keys give the same bytes, whatever their order', () => {
    const a = emitAccessor(['B_Two', 'A_One', 'B_Two'], OPTIONS).contents;
    const b = emitAccessor(['A_One', 'B_Two'], OPTIONS).contents;
    expect(a).toBe(b);
  });

  test('uses no syntax newer than C# 6, so an older WPF project compiles it', () => {
    const { contents } = emitAccessor(['A_One'], OPTIONS);
    expect(contents).not.toMatch(/^namespace [\w.]+;$/m); // file-scoped namespace is C# 10
    expect(contents).not.toContain('=> '); // not needed, and keeps the file plain
    expect(contents).not.toMatch(/= new\(/); // target-typed new is C# 9
  });

  test('a key that cannot be a C# member gets no member and is listed', () => {
    const { members, skipped, contents } = partitionAndEmit(['Ok_Key', 'has.dot', '9lead', 'class', 'Get', 'Strings']);
    expect(members).toEqual(['Ok_Key']);
    expect(skipped.map((s) => s.key).sort()).toEqual(['9lead', 'Get', 'Strings', 'class', 'has.dot']);
    expect(contents).toContain('Read them with Get("key")');
    expect(memberNames(contents)).toEqual(new Set(['Ok_Key']));
  });

  test('a resource class with another name is honored', () => {
    const { contents } = emitAccessor(['A_One'], { clrNamespace: 'My.App', resourceClass: 'Labels' });
    expect(contents).toContain('public static class Labels');
    expect(contents).toContain('"My.App.Labels"');
    expect(partitionAccessorKeys(['Labels', 'Strings'], 'Labels').members).toEqual(['Strings']);
  });

  test('clrNamespace is required', () => {
    expect(() => emitAccessor(['A_One'], {})).toThrow(/clrNamespace is required/);
  });
});

function partitionAndEmit(keys) {
  return emitAccessor(keys, OPTIONS);
}

describe('wpf-resx accessor: the extract loop writes it', () => {
  test('a real run writes Strings.cs with a member for every key the XAML references', () =>
    withFixture((tmp) => {
      const res = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(res.accessor).toMatchObject({ path: 'Properties/Strings.cs', action: 'written' });

      const source = readFileSync(join(tmp, 'Properties', 'Strings.cs'), 'utf8');
      const members = memberNames(source);
      const refs = referencedKeys(tmp);
      expect(refs.size).toBeGreaterThan(0);
      for (const key of refs) expect(members.has(key)).toBe(true);

      // The class follows the catalog: a key that was in the .resx before the run has a member too.
      const catalogKeys = parseResx(readFileSync(join(tmp, 'Properties', 'Strings.resx'), 'utf8')).map((e) => e.key);
      expect(members).toEqual(new Set(catalogKeys));
      expect(members.has('Placeholder')).toBe(true);
    }));

  test('a dry run reports the file and writes nothing', () =>
    withFixture((tmp) => {
      const dry = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), { ...OPTIONS, dryRun: true });
      expect(dry.accessor).toMatchObject({ path: 'Properties/Strings.cs', action: 'would-write' });
      expect(existsSync(join(tmp, 'Properties', 'Strings.cs'))).toBe(false);
    }));

  test('a second run leaves the file byte-identical and opens no backup batch', () =>
    withFixture((tmp) => {
      wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      const first = readFileSync(join(tmp, 'Properties', 'Strings.cs'));
      const again = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(again.accessor.action).toBe('unchanged');
      expect(again.batchId).toBeNull();
      expect(readFileSync(join(tmp, 'Properties', 'Strings.cs')).equals(first)).toBe(true);
    }));

  test('a deleted accessor comes back on the next run, though no XAML changes', () =>
    withFixture((tmp) => {
      wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      rmSync(join(tmp, 'Properties', 'Strings.cs'));
      const again = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(again.filesChanged).toBe(0);
      expect(again.accessor.action).toBe('written');
      expect(isGeneratedAccessor(readFileSync(join(tmp, 'Properties', 'Strings.cs'), 'utf8'))).toBe(true);
    }));

  test('a hand-written Strings.cs is never replaced', () =>
    withFixture((tmp) => {
      const mine = 'namespace FixtureApp.Properties { public static class Strings { } }\n';
      writeFileSync(join(tmp, 'Properties', 'Strings.cs'), mine, 'utf8');
      const res = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(res.accessor).toMatchObject({ action: 'skip', reason: 'hand-written-class' });
      expect(res.accessor.note).toMatch(/left it alone/);
      expect(readFileSync(join(tmp, 'Properties', 'Strings.cs'), 'utf8')).toBe(mine);
    }));

  test('a Visual Studio Strings.Designer.cs means no second class is written', () =>
    withFixture((tmp) => {
      writeFileSync(join(tmp, 'Properties', 'Strings.Designer.cs'), '// made by Visual Studio\n', 'utf8');
      const res = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(res.accessor).toMatchObject({ path: 'Properties/Strings.Designer.cs', action: 'skip', reason: 'designer-class-exists' });
      expect(res.accessor.note).toMatch(/must be public/);
      expect(existsSync(join(tmp, 'Properties', 'Strings.cs'))).toBe(false);
    }));

  test('rollback removes the accessor the run created', () =>
    withFixture((tmp) => {
      const before = readFileSync(join(tmp, 'Views', 'MainWindow.xaml'));
      const res = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(existsSync(join(tmp, 'Properties', 'Strings.cs'))).toBe(true);
      const back = rollback(tmp, res.batchId);
      expect(back.ok).toBe(true);
      expect(existsSync(join(tmp, 'Properties', 'Strings.cs'))).toBe(false);
      expect(readFileSync(join(tmp, 'Views', 'MainWindow.xaml')).equals(before)).toBe(true);
    }));

  test('rollback restores an accessor that an earlier run made', () =>
    withFixture((tmp) => {
      wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      const first = readFileSync(join(tmp, 'Properties', 'Strings.cs'));
      // A new display string appears, so the next run adds a key and rewrites the class.
      const page = join(tmp, 'Views', 'MainWindow.xaml');
      const xaml = readFileSync(page, 'utf8');
      const at = xaml.lastIndexOf('</');
      writeFileSync(page, `${xaml.slice(0, at)}<TextBlock Text="A brand new label" />\n${xaml.slice(at)}`, 'utf8');
      const second = wpfResxAdapter.extractXaml(tmp, scan(tmp, detect(tmp)), OPTIONS);
      expect(second.accessor.action).toBe('written');
      expect(readFileSync(join(tmp, 'Properties', 'Strings.cs')).equals(first)).toBe(false);
      expect(rollback(tmp, second.batchId).ok).toBe(true);
      expect(readFileSync(join(tmp, 'Properties', 'Strings.cs')).equals(first)).toBe(true);
    }));
});

describe('CLI: a WPF extract', () => {
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

  function withInventory(runIt) {
    return withFixture((tmp) => {
      const inv = join(tmp, '.inv.json');
      writeFileSync(inv, JSON.stringify(scan(tmp, detect(tmp))));
      return runIt(tmp, inv);
    });
  }

  test('names the accessor class in its summary line', () =>
    withInventory((tmp, inv) => {
      const r = run(['extract', tmp, '--inventory', inv, '--clr-namespace', 'FixtureApp.Properties']);
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('accessor class written → Properties/Strings.cs');
      expect(JSON.parse(r.stdout).accessor.action).toBe('written');
    }));

  test('says so when it does not write the class', () =>
    withInventory((tmp, inv) => {
      writeFileSync(join(tmp, 'Properties', 'Strings.cs'), 'namespace X { public static class Strings { } }\n', 'utf8');
      const r = run(['extract', tmp, '--inventory', inv, '--clr-namespace', 'FixtureApp.Properties']);
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('accessor class not written');
      expect(r.stderr).not.toContain('accessor class written');
    }));

  test('the config "wpf" block supplies the namespace, the folder and the cultures; a flag wins', () =>
    withInventory((tmp, inv) => {
      const cfgDir = join(tmp, '.vibe-lingual');
      mkdirSync(cfgDir, { recursive: true });
      writeFileSync(
        join(cfgDir, 'config.json'),
        JSON.stringify({ wpf: { clrNamespace: 'From.Config', resxDir: 'Resources', locales: ['de'] } }),
      );
      const r = run(['extract', tmp, '--inventory', inv]);
      expect(r.status).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.resxPath).toBe('Resources/Strings.resx');
      expect(out.localeFiles).toEqual(['Resources/Strings.de.resx']);
      expect(readFileSync(join(tmp, 'Resources', 'Strings.cs'), 'utf8')).toContain('namespace From.Config');
      expect(readFileSync(join(tmp, 'Views', 'MainWindow.xaml'), 'utf8')).toContain('clr-namespace:From.Config');
    }));

  test('a flag beats the config', () =>
    withInventory((tmp, inv) => {
      const cfgDir = join(tmp, '.vibe-lingual');
      mkdirSync(cfgDir, { recursive: true });
      writeFileSync(join(cfgDir, 'config.json'), JSON.stringify({ wpf: { clrNamespace: 'From.Config' } }));
      const r = run(['extract', tmp, '--inventory', inv, '--clr-namespace', 'From.Flag', '--dry-run']);
      expect(r.status).toBe(0);
      expect(JSON.parse(r.stdout).accessor).toMatchObject({ path: 'Properties/Strings.cs', action: 'would-write' });
      expect(readFileSync(join(tmp, 'Views', 'MainWindow.xaml'), 'utf8')).not.toContain('From.');
    }));

  test('with no namespace anywhere it stops, exit 2, and names both places to set it', () =>
    withInventory((tmp, inv) => {
      const r = run(['extract', tmp, '--inventory', inv]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--clr-namespace');
      expect(r.stderr).toContain('wpf.clrNamespace');
      expect(existsSync(join(tmp, 'Properties', 'Strings.cs'))).toBe(false);
    }));
});
