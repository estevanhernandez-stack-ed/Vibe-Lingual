// A desktop app with a folder named app/ or pages/ is still a desktop app.
// Found 2026-12-17 on a small WPF app whose project folder was App/: Windows
// matches app/ without regard to case, the router probe answered 'app', and the
// desktop probes never ran, so the app was read as a Next.js app.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detect } from '../engine/detect.mjs';

const WPF_CSPROJ =
  '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>WinExe</OutputType>' +
  '<TargetFramework>net8.0-windows</TargetFramework><UseWPF>true</UseWPF></PropertyGroup></Project>\n';
const WINUI_CSPROJ =
  '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>WinExe</OutputType>' +
  '<TargetFramework>net8.0-windows10.0.19041.0</TargetFramework><UseWinUI>true</UseWinUI></PropertyGroup></Project>\n';
const XAML = '<Page xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"><TextBlock Text="Hello there" /></Page>\n';

const roots = [];
function makeRoot(files) {
  const root = mkdtempSync(join(tmpdir(), 'vl-desktop-'));
  roots.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const full = join(root, ...rel.split('/'));
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

describe('detect — a desktop app with app/ or pages/ folders', () => {
  test('a WPF project inside a folder named app/ is stack wpf', () => {
    const d = detect(makeRoot({ 'app/App.csproj': WPF_CSPROJ, 'app/MainWindow.xaml': XAML }));
    expect(d.app.stack).toBe('wpf');
    expect(d.app.routerType).toBe('unknown');
    expect(d.app.ssrFiles).toEqual([]);
    expect(d.app.wpf.csprojFiles).toEqual(['app/App.csproj']);
  });

  test('a WinUI project with a pages/ folder at its root is stack winui', () => {
    const d = detect(makeRoot({ 'Shell.csproj': WINUI_CSPROJ, 'pages/HomePage.xaml': XAML }));
    expect(d.app.stack).toBe('winui');
    expect(d.app.routerType).toBe('unknown');
  });

  test('a WPF project under src/app/ is stack wpf', () => {
    const d = detect(makeRoot({ 'src/app/App.csproj': WPF_CSPROJ, 'src/app/MainWindow.xaml': XAML }));
    expect(d.app.stack).toBe('wpf');
  });

  test('with a package.json, an app/ folder is still a JS signal', () => {
    const d = detect(
      makeRoot({
        'package.json': '{"name":"web","dependencies":{}}\n',
        'app/page.tsx': 'export default function Page() { return null; }\n',
        'tools/Helper.csproj': WPF_CSPROJ,
      })
    );
    expect(d.app.stack).toBe('js');
    expect(d.app.routerType).toBe('app');
    expect(d.app.wpf).toBeUndefined();
  });

  test('a folder with no package.json, no csproj and an app/ folder stays js', () => {
    const d = detect(makeRoot({ 'app/page.tsx': 'export default function Page() { return null; }\n' }));
    expect(d.app.stack).toBe('js');
    expect(d.app.routerType).toBe('app');
  });
});
