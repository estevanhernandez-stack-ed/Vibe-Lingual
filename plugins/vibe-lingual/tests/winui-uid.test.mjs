// WinUI Uid naming policy (KTD-8): one Uid per element, no dot, a collision is
// staged and never suffixed.

import { UidRegistry, defaultPrefix } from '../engine/adapters/winui-resw/uid.mjs';

const site = (extra = {}) => ({
  file: 'Views/SettingsDialog.xaml',
  line: 4,
  text: 'Check my library',
  elementName: 'Button',
  uid: null,
  automationId: null,
  property: 'Content',
  ...extra,
});

const reg = (opts = {}) =>
  new UidRegistry({ policy: 'automationId-first', prefix: 'Settings', existingKeys: new Set(), ...opts });

describe('defaultPrefix', () => {
  test.each([
    ['Views/SettingsDialog.xaml', 'Settings'],
    ['Views/LibraryView.xaml', 'Library'],
    ['Pages/HomePage.xaml', 'Home'],
    ['MainWindow.xaml', 'Main'],
    ['Views/Tools.xaml', 'Tools'],
    ['Views/Dialog.xaml', 'Dialog'],
  ])('%s -> %s', (rel, want) => {
    expect(defaultPrefix(rel)).toBe(want);
  });
});

describe('UidRegistry', () => {
  test('an element with an x:Uid keeps it', () => {
    const r = reg();
    expect(r.uidFor(site({ uid: 'MyOwnUid', automationId: 'Other' }), { key: 'a' })).toEqual({ uid: 'MyOwnUid' });
  });

  test('automationId-first uses a literal dot-free id', () => {
    expect(reg().uidFor(site({ automationId: 'LibraryCheckRun' }), { key: 'a' })).toEqual({
      uid: 'LibraryCheckRun',
    });
  });

  test('a dotted or absent id falls through to prefix + Thing', () => {
    const r = reg();
    expect(r.uidFor(site({ automationId: 'SettingsGroup.appearance' }), { key: 'a' })).toEqual({
      uid: 'SettingsCheckMyLibrary',
    });
    expect(r.uidFor(site({ line: 9, text: 'Other words here now' }), { key: 'b' })).toEqual({
      uid: 'SettingsOtherWordsHere',
    });
  });

  test('Thing is the PascalCase of x:Name when there is one', () => {
    expect(reg().uidFor(site(), { key: 'a', name: 'apply_button' })).toEqual({ uid: 'SettingsApplyButton' });
  });

  test('Thing keeps letters and digits only', () => {
    expect(reg().uidFor(site({ text: 'Save & close (2)...' }), { key: 'a' })).toEqual({
      uid: 'SettingsSaveClose2',
    });
  });

  test('generated ignores the id', () => {
    const r = reg({ policy: 'generated' });
    expect(r.uidFor(site({ automationId: 'LibraryCheckRun' }), { key: 'a' })).toEqual({
      uid: 'SettingsCheckMyLibrary',
    });
  });

  test('the same element asked twice gets the same Uid', () => {
    const r = reg();
    const a = r.uidFor(site(), { key: 'a' });
    const b = r.uidFor(site({ property: 'ToolTipService.ToolTip', text: 'different words' }), { key: 'a' });
    expect(b).toEqual(a);
  });

  test('a second element producing a taken Uid is staged, never suffixed', () => {
    const r = reg();
    expect(r.uidFor(site(), { key: 'a' })).toEqual({ uid: 'SettingsCheckMyLibrary' });
    expect(r.uidFor(site({ line: 20 }), { key: 'b' })).toEqual({ staged: 'uid-collision' });
  });

  test('an element-less call keys by file, line and element name', () => {
    const r = reg();
    expect(r.uidFor(site())).toEqual({ uid: 'SettingsCheckMyLibrary' });
    expect(r.uidFor(site())).toEqual({ uid: 'SettingsCheckMyLibrary' });
    expect(r.uidFor(site({ line: 5 }))).toEqual({ staged: 'uid-collision' });
  });

  test('a Uid that is already a key prefix in existingKeys is staged', () => {
    const r = reg({ existingKeys: new Set(['SettingsCheckMyLibrary.Content']) });
    expect(r.uidFor(site(), { key: 'a' })).toEqual({ staged: 'uid-collision' });
  });

  test('a kept x:Uid is not a collision with its own existing keys', () => {
    const r = reg({ existingKeys: new Set(['MyUid.Content']) });
    expect(r.uidFor(site({ uid: 'MyUid' }), { key: 'a' })).toEqual({ uid: 'MyUid' });
  });

  test('an automation id already used as another element Uid is staged', () => {
    const r = reg();
    expect(r.uidFor(site({ automationId: 'Same' }), { key: 'a' })).toEqual({ uid: 'Same' });
    expect(r.uidFor(site({ automationId: 'Same', line: 8 }), { key: 'b' })).toEqual({ staged: 'uid-collision' });
  });

  test('two elements sharing one source x:Uid: the second is staged', () => {
    const r = reg();
    expect(r.uidFor(site({ uid: 'Shared' }), { key: 'a' })).toEqual({ uid: 'Shared' });
    expect(r.uidFor(site({ uid: 'Shared' }), { key: 'b' })).toEqual({ staged: 'uid-collision' });
  });

  test('a dotted source x:Uid is staged, never rewritten', () => {
    expect(reg().uidFor(site({ uid: 'A.B' }), { key: 'a' })).toEqual({ staged: 'uid-invalid' });
  });

  test('a value with no usable words and no name is staged', () => {
    expect(reg().uidFor(site({ text: '...' }), { key: 'a' })).toEqual({ staged: 'uid-unnameable' });
  });

  test('a Uid never contains a dot', () => {
    const r = reg({ prefix: 'Set.tings' });
    const out = r.uidFor(site(), { key: 'a' });
    expect(out.uid).not.toMatch(/\./);
  });

  test('prefix defaults from the file name', () => {
    const r = new UidRegistry({ policy: 'generated', existingKeys: new Set(), file: 'Views/LibraryView.xaml' });
    expect(r.uidFor(site({ file: 'Views/LibraryView.xaml' }), { key: 'a' })).toEqual({
      uid: 'LibraryCheckMyLibrary',
    });
  });
});
