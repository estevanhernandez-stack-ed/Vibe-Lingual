// WinUI scanner (KTD-8): WinUI display properties, per-site identity, and the
// scan() dispatch on stack === 'winui'. The WPF inventory stays byte-identical.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detect } from '../engine/detect.mjs';
import { scan } from '../engine/scan.mjs';
import { scanXamlFileDetailed } from '../engine/scan-xaml.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WINUI_APP = join(here, 'fixtures', 'winui-app');
const WPF_APP = join(here, 'fixtures', 'wpf-app');

function detailed(rel) {
  const text = readFileSync(join(WINUI_APP, rel), 'utf8');
  return scanXamlFileDetailed(rel, text, { stack: 'winui' });
}

const DIALOG = 'Views/SettingsDialog.xaml';
const byText = (sites, t) => sites.find((s) => s.text === t);

describe('scan — WinUI display properties', () => {
  const sites = detailed(DIALOG);

  test.each([
    ['Dialog heading', 'ContentDialog', 'Title'],
    ['Apply now', 'ContentDialog', 'PrimaryButtonText'],
    ['Revert later', 'ContentDialog', 'SecondaryButtonText'],
    ['Dismiss it', 'ContentDialog', 'CloseButtonText'],
    ['Sync enabled', 'ToggleSwitch', 'Header'],
    ['Syncing on', 'ToggleSwitch', 'OnContent'],
    ['Syncing off', 'ToggleSwitch', 'OffContent'],
    ['Library home', 'NavigationViewItem', 'Content'],
    ['Refresh list', 'AppBarButton', 'Label'],
    ['Shown to other players', 'TextBox', 'Description'],
  ])('%s is a site on %s.%s', (text, el, prop) => {
    const s = byText(sites, text);
    expect(s).toBeDefined();
    expect(s.kind).toBe('xaml-text');
    expect(s.elementName).toBe(el);
    expect(s.property).toBe(prop);
  });

  test('attached properties keep their full name', () => {
    const s = scanXamlFileDetailed('a.xaml', '<Button AutomationProperties.Name="Go" ToolTipService.ToolTip="Tip text" />');
    expect(s.find((x) => x.text === 'Go').property).toBe('AutomationProperties.Name');
    expect(s.find((x) => x.text === 'Tip text').property).toBe('ToolTipService.ToolTip');
  });
});

describe('scan — WinUI per-site identity', () => {
  const sites = detailed(DIALOG);

  test('uid is the element x:Uid or null', () => {
    expect(byText(sites, 'Apply now').uid).toBe('SettingsDialog');
    expect(byText(sites, 'Sync enabled').uid).toBeNull();
    expect(byText(sites, 'Row label').uid).toBe('RowLabel');
  });

  test('automationId is a literal id, null for a binding or when absent', () => {
    expect(byText(sites, 'Shown to other players').automationId).toBe('NameBox');
    expect(byText(sites, 'Bound id here').automationId).toBeNull();
    expect(byText(sites, 'Sync enabled').automationId).toBeNull();
  });

  test('inDataTemplate is true only inside a DataTemplate', () => {
    expect(byText(sites, 'Row label').inDataTemplate).toBe(true);
    expect(byText(sites, 'Sync enabled').inDataTemplate).toBe(false);
  });

  test('element text and property-element text carry identity too', () => {
    const s = scanXamlFileDetailed(
      'a.xaml',
      '<Page><Button x:Uid="Go"><Button.Content>Press here</Button.Content></Button><TextBlock x:Uid="Plain">Plain words</TextBlock></Page>',
    );
    const pe = s.find((x) => x.text === 'Press here');
    expect(pe.uid).toBe('Go');
    expect(pe.elementName).toBe('Button');
    expect(pe.property).toBe('Content');
    const plain = s.find((x) => x.text === 'Plain words');
    expect(plain.uid).toBe('Plain');
    expect(plain.elementName).toBe('TextBlock');
    expect(plain.property).toBeNull();
  });
});

describe('scan — dispatch on stack winui', () => {
  test('a WinUI app is scanned through the XAML scanner', () => {
    const inv = scan(WINUI_APP, detect(WINUI_APP));
    expect(inv.app.stack).toBe('winui');
    const texts = inv.sites.map((s) => s.text);
    expect(texts).toContain('Welcome to the fixture.');
    expect(texts).toContain('Apply now');
    expect(inv.sites.length).toBeGreaterThan(10);
  });

  test('the persisted inventory sites carry no identity fields (schema stays closed)', () => {
    const inv = scan(WINUI_APP, detect(WINUI_APP));
    for (const s of inv.sites) {
      expect(s.uid).toBeUndefined();
      expect(s.automationId).toBeUndefined();
    }
  });

  test('the WPF inventory is unchanged by the new whitelist', () => {
    const inv = scan(WPF_APP, detect(WPF_APP));
    expect(inv.sites.length).toBe(12);
  });
});



// Found by the 626 dry run (L4 item 6): the JS-shaped gates dropped 23 real labels
// (ALL-CAPS words, two-letter labels, a path placeholder) that 626's fence counts.
describe('scan — WinUI keeps short and ALL-CAPS labels', () => {
  const xaml =
    '<Page><TextBlock Text="MODS" /><Button Content="SP" /><TextBlock>TOOLS</TextBlock>' +
    '<TextBox PlaceholderText="C:\\...\\common\\YourGame" /><Button Content="Auto-detect" />' +
    '<TextBlock Text="12" /><TextBlock Text="..." /></Page>';

  test('with stack winui every letter-bearing display literal is a site', () => {
    const texts = scanXamlFileDetailed('a.xaml', xaml, { stack: 'winui' }).map((s) => s.text);
    expect(texts).toEqual(['MODS', 'SP', 'TOOLS', 'C:\\...\\common\\YourGame', 'Auto-detect']);
  });

  test('the WPF scan (no stack option) still drops them', () => {
    const texts = scanXamlFileDetailed('a.xaml', xaml).map((s) => s.text);
    expect(texts).not.toContain('MODS');
    expect(texts).not.toContain('SP');
  });

});

describe('scan — x:Boolean text is a value, never copy', () => {
  test.each(['x:Boolean', 'x:Double', 'x:Int32'])('%s', (tag) => {
    const s = scanXamlFileDetailed('a.xaml', `<Page><Setter><${tag}>True</${tag}></Setter><TextBlock Text="Keep me" /></Page>`, { stack: 'winui' });
    expect(s.map((x) => x.text)).toEqual(['Keep me']);
  });
});
