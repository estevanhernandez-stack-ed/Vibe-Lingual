// WinUI stack detection (KTD-8). <UseWinUI>true</UseWinUI> is its own stack,
// checked before the WPF arm: a WinUI csproj also carries a `-windows`
// TargetFramework, which the WPF marker would otherwise claim.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detect } from '../engine/detect.mjs';
import { resolveAdapter } from '../engine/adapters/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WINUI_APP = join(here, 'fixtures', 'winui-app');
const WPF_APP = join(here, 'fixtures', 'wpf-app');
const JS_APP = join(here, 'fixtures', 'app-router-no-intl');

describe('detect — WinUI stack', () => {
  test('a UseWinUI + -windows csproj detects winui, never wpf', () => {
    const d = detect(WINUI_APP);
    expect(d.app.stack).toBe('winui');
    expect(d.app.wpf).toBeUndefined();
    expect(d.app.winui.csprojFiles).toEqual(['FixtureWinUi.csproj']);
  });

  test('the winui block counts XAML and lists .resw files', () => {
    const d = detect(WINUI_APP);
    expect(d.app.winui.xamlFileCount).toBe(2);
    expect(d.app.winui.reswFiles).toEqual(['Strings/en-US/Resources.resw']);
  });

  test('a Strings/<culture>/Resources.resw maps to existingI18n.lib "resw"', () => {
    const d = detect(WINUI_APP);
    expect(d.existingI18n.lib).toBe('resw');
    expect(d.existingI18n.languageList).toBeNull();
    expect(d.existingI18n.localePref).toBeNull();
  });

  test('resolveAdapter never resolves a WinUI app to wpf-resx', () => {
    const r = resolveAdapter(detect(WINUI_APP));
    expect(r.adapter === null || r.adapter.id !== 'wpf-resx').toBe(true);
    expect(r.framework).not.toBe('wpf-resx');
  });

  test('the WPF fixture still detects wpf, the JS fixture still js', () => {
    const wpf = detect(WPF_APP);
    expect(wpf.app.stack).toBe('wpf');
    expect(wpf.app.winui).toBeUndefined();
    expect(wpf.existingI18n.lib).toBe('resx');
    const js = detect(JS_APP);
    expect(js.app.stack).toBe('js');
    expect(js.app.winui).toBeUndefined();
  });
});
