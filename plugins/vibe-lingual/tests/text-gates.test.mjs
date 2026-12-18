// The shared text gates decide whether a string is copy or machinery. A gate that is
// too wide drops a real label with no trace.
//
// Issue #4: a Button Content="Re-authenticate" was missing from a 1,200-line XAML file,
// the only miss in 480 strings. The first reading was a tokenizer fault. The real
// cause was here: the CSS-class gate matches any word with a hyphen in it.

import { isUserFacingText, isCompoundWord, isCssClassString } from '../engine/text-heuristics.mjs';
import { scanXamlFileDetailed } from '../engine/scan-xaml.mjs';

describe('text gates: a compound word is copy', () => {
  test.each(['Re-authenticate', 'Sign-in', 'E-mail', 'Wi-Fi', 'Drag-and-drop', 'Yes/No', 'On/Off', 'N/A'])(
    '%s is user-facing text',
    (label) => {
      expect(isCompoundWord(label)).toBe(true);
      for (const kind of ['xaml-text', 'jsx-text', 'title', 'placeholder', 'aria-label']) {
        expect(isUserFacingText(label, kind)).toBe(true);
      }
    },
  );

  test.each(['flex-col', 'bg-black/50', 'w-1/2', 'text-[10px]', 'src/app', 'items-center', 'Flex-1', 'md:flex-row'])(
    '%s is still machinery',
    (token) => {
      expect(isCompoundWord(token)).toBe(false);
      expect(isUserFacingText(token, 'jsx-text')).toBe(false);
    },
  );

  test('the gates the compound-word check sits in front of are unchanged', () => {
    expect(isCssClassString('Re-authenticate')).toBe(true); // why the check is needed
    expect(isUserFacingText('MAX_LEN', 'title')).toBe(false);
    expect(isUserFacingText('user.name', 'title')).toBe(false);
    expect(isUserFacingText('submitButton', 'title')).toBe(false);
    expect(isUserFacingText('Save', 'xaml-text')).toBe(true);
    expect(isUserFacingText('Launch As', 'xaml-text')).toBe(true);
  });
});

describe('scan-xaml: the issue #4 shape', () => {
  // The button from the report: a multi-line open tag, a display attribute, then a
  // Command whose value holds nested braces.
  const xaml = [
    '<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation">',
    '  <StackPanel>',
    '    <Button Content="Friends" />',
    '    <!-- Re-authenticate (visible when SessionExpired OR SessionLimited) -->',
    '    <Button Content="Re-authenticate"',
    '            Command="{Binding DataContext.ReauthenticateCommand, RelativeSource={RelativeSource AncestorType=Window}}"',
    '            CommandParameter="{Binding}"',
    '            Padding="12,6" Margin="0,0,8,0">',
    '    </Button>',
    '    <Button Content="Remove" ToolTip="Sign-in is needed first" />',
    '  </StackPanel>',
    '</Window>',
  ].join('\n');

  test('WPF: the hyphenated label is inventoried, on its own line', () => {
    const sites = scanXamlFileDetailed('Views/MainWindow.xaml', xaml);
    expect(sites.map((s) => s.text)).toEqual(['Friends', 'Re-authenticate', 'Remove', 'Sign-in is needed first']);
    expect(sites.find((s) => s.text === 'Re-authenticate')).toMatchObject({ line: 5, kind: 'xaml-text' });
  });

  test('WinUI: the same file gives the same four sites', () => {
    const sites = scanXamlFileDetailed('Views/MainWindow.xaml', xaml, { stack: 'winui' });
    expect(sites.map((s) => s.text)).toEqual(['Friends', 'Re-authenticate', 'Remove', 'Sign-in is needed first']);
  });
});
