// WinUI x:Uid transform (KTD-8): attributes and sole text become keys under one
// x:Uid per element; whatever cannot be named is staged and left untouched.

import { transformWinUiSource } from '../engine/adapters/winui-resw/transform.mjs';
import { UidRegistry } from '../engine/adapters/winui-resw/uid.mjs';

const NS = 'xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"';
const doc = (body) => `<UserControl ${NS}>\n${body}\n</UserControl>\n`;
const run = (text, opts = {}) =>
  transformWinUiSource(text, 'Views/SettingsDialog.xaml', {
    registry: new UidRegistry({ policy: 'automationId-first', prefix: 'Settings', existingKeys: new Set(), ...opts }),
  });

describe('attributes', () => {
  test('a display attribute is removed, the element gains one x:Uid, the entry is <uid>.<Property>', () => {
    const r = run(doc('  <Button Content="Save a copy" />'));
    expect(r.changed).toBe(true);
    expect(r.newText).toContain('<Button x:Uid="SettingsSaveACopy" />');
    expect(r.newText).not.toContain('Content=');
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({
      key: 'SettingsSaveACopy.Content',
      value: 'Save a copy',
      literal: 'Save a copy',
      file: 'Views/SettingsDialog.xaml',
      kind: 'xaml-text',
      property: 'Content',
    });
    expect(r.staged).toEqual([]);
  });

  test('two display attributes on one element: one x:Uid, two entries', () => {
    const r = run(doc('  <Button Content="Save" ToolTipService.ToolTip="Save the file" />'));
    expect(r.newText.match(/x:Uid=/g)).toHaveLength(1);
    expect(r.entries.map((e) => e.key)).toEqual([
      'SettingsSave.Content',
      'SettingsSave.[using:Microsoft.UI.Xaml.Controls]ToolTipService.ToolTip',
    ]);
  });

  test('an element that already has x:Uid keeps it; keys go under it', () => {
    const r = run(doc('  <Button x:Uid="SaveButton" Content="Save" AutomationProperties.Name="Save it" />'));
    expect(r.newText.match(/x:Uid=/g)).toHaveLength(1);
    expect(r.newText).toContain('<Button x:Uid="SaveButton" />');
    expect(r.entries.map((e) => e.key)).toEqual([
      'SaveButton.Content',
      'SaveButton.[using:Microsoft.UI.Xaml.Automation]AutomationProperties.Name',
    ]);
  });

  test('attached-property keys use the two bracketed forms verbatim', () => {
    const r = run(
      doc('  <Button AutomationProperties.AutomationId="Go" AutomationProperties.Name="Go now" AutomationProperties.HelpText="Starts it" ToolTipService.ToolTip="Go there" />'),
    );
    const keys = r.entries.map((e) => e.key);
    expect(keys).toContain('Go.[using:Microsoft.UI.Xaml.Automation]AutomationProperties.Name');
    expect(keys).toContain('Go.[using:Microsoft.UI.Xaml.Automation]AutomationProperties.HelpText');
    expect(keys).toContain('Go.[using:Microsoft.UI.Xaml.Controls]ToolTipService.ToolTip');
    // the AutomationId is identity: it stays
    expect(r.newText).toContain('AutomationProperties.AutomationId="Go"');
  });

  test('a DataTemplate site converts', () => {
    const r = run(doc('  <DataTemplate><TextBlock Text="Row label" /></DataTemplate>'));
    expect(r.entries[0].key).toBe('SettingsRowLabel.Text');
    expect(r.newText).toContain('<TextBlock x:Uid="SettingsRowLabel" />');
  });

  test('entities: value is decoded, literal is as written', () => {
    const r = run(doc('  <Button Content="Save a copy&#x2026;" />'));
    expect(r.entries[0].value).toBe('Save a copy\u2026');
    expect(r.entries[0].literal).toBe('Save a copy&#x2026;');
  });

  test('a {} escape prefix is stripped from value and literal', () => {
    const r = run(doc('  <Button Content="{}{count} items here" />'));
    expect(r.entries[0].value).toBe('{count} items here');
    expect(r.entries[0].literal).toBe('{count} items here');
    expect(r.newText).not.toContain('{}');
  });

  test('bindings are never touched', () => {
    const src = doc(
      '  <Button Content="{x:Bind Title}" ToolTipService.ToolTip="{Binding Tip}" AutomationProperties.Name="{StaticResource Name}" />',
    );
    const r = run(src);
    expect(r.changed).toBe(false);
    expect(r.newText).toBe(src);
    expect(r.entries).toEqual([]);
  });
});

describe('sole text content', () => {
  test.each([
    ['TextBlock', 'Hello there world', 'Text', 'SettingsHelloThereWorld'],
    ['Button', 'Check my library', 'Content', 'SettingsCheckMyLibrary'],
    ['CheckBox', 'Show tips again', 'Content', 'SettingsShowTipsAgain'],
  ])('<%s> collapses to a self-closing element', (el, text, prop, uid) => {
    const r = run(doc(`  <${el}>${text}</${el}>`));
    expect(r.newText).toContain(`<${el} x:Uid="${uid}" />`);
    expect(r.newText).not.toContain(text);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ key: `${uid}.${prop}`, value: text, property: prop });
  });

  test('sole text and an attribute on one element share one x:Uid', () => {
    const r = run(doc('  <Button ToolTipService.ToolTip="Opens things">Open it</Button>'));
    expect(r.newText.match(/x:Uid=/g)).toHaveLength(1);
    expect(r.entries.map((e) => e.key).sort()).toEqual([
      'SettingsOpensThings.Content',
      'SettingsOpensThings.[using:Microsoft.UI.Xaml.Controls]ToolTipService.ToolTip',
    ]);
  });

  test('text entities decode and the literal stays as written', () => {
    const r = run(doc('  <TextBlock>Fish &amp; chips</TextBlock>'));
    expect(r.entries[0].value).toBe('Fish & chips');
    expect(r.entries[0].literal).toBe('Fish &amp; chips');
  });
});

describe('element identity', () => {
  test('two same-type elements on one line get their own Uids', () => {
    const r = run(doc('  <StackPanel><Button Content="Save" /><Button Content="Cancel" /></StackPanel>'));
    expect(r.newText).toContain('<Button x:Uid="SettingsSave" />');
    expect(r.newText).toContain('<Button x:Uid="SettingsCancel" />');
    expect(r.entries.map((e) => e.key)).toEqual(['SettingsSave.Content', 'SettingsCancel.Content']);
    expect(r.staged).toEqual([]);
  });

  test('x:Name names the Uid', () => {
    const r = run(doc('  <Button x:Name="saveButton" Content="Save" />'));
    expect(r.entries[0].key).toBe('SettingsSaveButton.Content');
  });
});

describe('staging', () => {
  const stagedOne = (body, opts) => {
    const src = doc(body);
    const r = run(src, opts);
    expect(r.newText).toBe(src);
    expect(r.changed).toBe(false);
    expect(r.entries).toEqual([]);
    expect(r.staged).toHaveLength(1);
    return r.staged[0];
  };

  test('inline-content: a TextBlock holding a Run and a Hyperlink', () => {
    const src = doc('  <TextBlock>Read the <Run>guide</Run> or <Hyperlink>go there</Hyperlink> now</TextBlock>');
    const r = run(src);
    // the TextBlock's own text runs stage; the Run's sole text converts (its own element)
    const inline = r.staged.filter((s) => s.reason === 'inline-content');
    expect(inline.map((s) => s.text)).toEqual(['Read the', 'now']);
    expect(inline[0]).toMatchObject({ file: 'Views/SettingsDialog.xaml', kind: 'xaml-text', line: 2 });
    expect(r.staged.find((s) => s.text === 'go there').reason).toBe('no-text-property');
    expect(r.newText).toContain('<TextBlock>Read the <Run x:Uid="SettingsGuide" /> or <Hyperlink>go there</Hyperlink> now</TextBlock>');
  });

  test('property-element: <Button.Content>', () => {
    expect(stagedOne('  <Button><Button.Content>Do the thing</Button.Content></Button>').reason).toBe('property-element');
  });

  test('uid-collision: the second of two same-shape elements', () => {
    const src = doc('  <StackPanel><Button Content="Save" /><Button Content="Save" /></StackPanel>');
    const r = run(src);
    expect(r.entries).toHaveLength(1);
    expect(r.staged).toHaveLength(1);
    expect(r.staged[0].reason).toBe('uid-collision');
    expect(r.newText.match(/Content="Save"/g)).toHaveLength(1);
  });

  test('bound-uid: x:Uid is a binding', () => {
    expect(stagedOne('  <Button x:Uid="{x:Bind Foo}" Content="Save" />').reason).toBe('bound-uid');
  });

  test('not-sole-content: text beside a child element', () => {
    expect(stagedOne('  <StackPanel>Some leading words<Button /></StackPanel>').reason).toBe('not-sole-content');
  });

  test('no-text-property: an element with no text property', () => {
    expect(stagedOne('  <Grid>Some words here</Grid>').reason).toBe('no-text-property');
  });

  test('a staged element is left whole while a convertible neighbour converts', () => {
    const r = run(doc('  <StackPanel><Grid>Some words here</Grid><Button Content="Save" /></StackPanel>'));
    expect(r.staged).toHaveLength(1);
    expect(r.entries).toHaveLength(1);
    expect(r.newText).toContain('<Grid>Some words here</Grid>');
  });
});

describe('idempotence and line endings', () => {
  test('a second run is a no-op', () => {
    const first = run(doc('  <Button Content="Save" ToolTipService.ToolTip="Save it now" />\n  <TextBlock>Hello there world</TextBlock>'));
    expect(first.changed).toBe(true);
    const second = run(first.newText);
    expect(second.changed).toBe(false);
    expect(second.entries).toEqual([]);
    expect(second.newText).toBe(first.newText);
  });

  test('CRLF files stay CRLF', () => {
    const src = doc('  <Button\n      Content="Save"\n      Width="10" />').replace(/\n/g, '\r\n');
    const r = run(src);
    expect(r.changed).toBe(true);
    expect(r.newText).not.toMatch(/(?<!\r)\n/);
    expect(r.newText).toContain('x:Uid="SettingsSave"');
  });
});

describe('labels the JS gates would drop (626 dry run)', () => {
  test('an ALL-CAPS label and a two-letter label are keyed', () => {
    const r = run(doc('  <TextBlock Text="MODS" />\n  <Button Content="SP" />'));
    expect(r.entries.map((e) => e.literal)).toEqual(['MODS', 'SP']);
    expect(r.newText).not.toContain('Text="MODS"');
  });
});
