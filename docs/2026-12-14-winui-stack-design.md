# WinUI 3 stack support: the `winui-resw` writer

> Dated addendum to `spec.md`, per the banner-correct-don't-rewrite convention. Motivated by the 626 Mod Launcher's
> localization (its roadmap step L4): a WinUI 3 app with about 493 display literals in 27 XAML files left after its
> Settings surface was converted by hand. The `wpf-resx` writer swept RoRoRo's 29 XAML files at about 99%. WinUI
> localizes differently, so it needs its own writer behind the same seam.

## KTD-8: WinUI is its own stack, checked before WPF

Today `detect` tags any `.csproj` with a `-windows` TargetFramework as `stack: 'wpf'` (`WPF_CSPROJ_MARKER_RE`). A
WinUI 3 app has that framework too, so it detects as WPF, and `wpf-resx` claims it. That writer emits
`{x:Static loc:Strings.Key}`, which WinUI XAML does not support. The app would fail at load.

The fix comes first, before any writer code:

- A `.csproj` with `<UseWinUI>true</UseWinUI>` sets `app.stack = 'winui'`. This check runs before the WPF check.
- A WinUI detection adds `app.winui = { csprojFiles, xamlFileCount, reswFiles }`, and maps `existingI18n.lib` to
  `'resw'` when a `Strings/<culture>/Resources.resw` exists.
- `wpf-resx` claims only `stack === 'wpf'`, which it already does. `winui-resw` claims only `stack === 'winui'`.
- A test pins it: a fixture `.csproj` with `UseWinUI` and a `-windows` TFM resolves to `winui-resw`, never to
  `wpf-resx`. The JS path and the WPF fixtures stay byte-identical.
- The schema gains the optional `stack: 'winui'` and `winui` fields. `schemaVersion` stays 1.

## How WinUI localizes, and what that changes

WPF swaps a value span for a reference, so identical text can share one key. WinUI uses `x:Uid`:

- An element gets one `x:Uid`. The resource loader applies every key named `<Uid>.<Property>` to that element.
- An attached property's key carries its namespace: `<Uid>.[using:Microsoft.UI.Xaml.Automation]AutomationProperties.Name`
  and `<Uid>.[using:Microsoft.UI.Xaml.Controls]ToolTipService.ToolTip`. Both forms are proven live on a WinUI 3 build
  (626, 2026-12-14).
- The attribute is removed from the XAML. A value left in place is overridden at load, so leaving it hides drift.
- Keys belong to an element, so **two elements never share a key**, even with identical text. The registry dedupes by
  element, not by text.
- A `.` in a resource name is a path separator for `x:Uid`. So a Uid holds no dot.

## The scanner: shared, with WinUI's properties added

`scan-xaml.mjs` serves both stacks. The tokenizer is unchanged. The whitelist gains WinUI display properties it lacks:
`PlaceholderText` (already there), `PrimaryButtonText`, `SecondaryButtonText`, `CloseButtonText`, `Title` on
`ContentDialog`, `OffContent`, `OnContent`, `Header` on `ToggleSwitch` and `NavigationViewItem`, `Label` on
`AppBarButton`, and `Description`. Each new property gets a fixture row.

The scanner also records, per site: the element's `x:Uid` if it has one, its `AutomationProperties.AutomationId` if
it is a literal (not a binding), and whether the site sits inside a `DataTemplate`. These feed the naming policy.

## The transform

`transformWinUiSource(text, relPosix, options)`, a pure function, same return shape as `wpf-resx`:
`{ newText, entries, staged, changed }`.

Converted automatically:

- A whitelisted display attribute: the element gets an `x:Uid` (or keeps its own), the attribute is removed, and an
  entry `<Uid>.<Property>` holds the decoded value. Attached properties take the bracketed form above.
- The sole text content of an element with a known text property (`TextBlock`, `Button`, `CheckBox`, and the rest of
  the WPF table that exists in WinUI): the content is removed, the element self-closes, and the entry is
  `<Uid>.<TextProperty>`.
- Several properties on one element share its one `x:Uid`.
- An element inside a `DataTemplate` is converted like any other. The resource loader applies the keys per instance.

Sent to a human (staged, each with a reason, never guessed):

- Inline content: `Run`, `Hyperlink` or mixed text inside a `TextBlock` or `RichTextBlock`. A sentence split across
  inlines needs one whole key built in code.
- Property-element syntax (`<Button.Content>…</Button.Content>`).
- A Uid the naming policy cannot produce, or a Uid that collides with another in the same file.
- A display value on an element whose `x:Uid` is bound or computed.

Idempotent by construction: a converted attribute is gone, so the scanner never sees it again. A second run changes
no file and adds no entry.

## The naming policy (config)

The writer stays generic. The policy comes from config, `winui.uidPolicy`:

- `automationId-first`: a literal, dot-free `AutomationId` is the Uid. Otherwise `<prefix><Thing>`, where `prefix`
  is per file (`winui.uidPrefix`, default: the file's base name without `View`, `Dialog` or `Page`), and `<Thing>` is
  the PascalCase of the element's `x:Name`, else of the property and the first words of the value.
- `generated`: always `<prefix><Thing>`.

A Uid must be unique in its file and must not already be a key prefix for another element in the `.resw`. A collision
is staged, never suffixed with a number.

## The .resw writer and the conversion manifest

`resw.mjs` is the `resx.mjs` writer with the `.resw` path and no designer class. The file is the same XML schema. It
backs up the existing file first, merges entries in key order, refuses a duplicate key with a different value, and
writes the same bytes for the same input.

The writer also emits a **conversion manifest**, JSON, one row per entry:
`{ key, literal, file, line, kind, property }`, where `literal` is the value exactly as written in the XAML
(entities not decoded). A consuming app turns it into its own records. The writer knows nothing about any app's
ledger.

## The rest of the contract

- `wire()`: when the app already has a `Strings/en-US/Resources.resw`, it returns no files and a note saying so.
  Otherwise it returns an empty `Resources.resw` template and a note on the `x:Uid` mechanism.
- `emitParityTest` and `emitGuard`: v1 stands down with a clear message. A WinUI app's fences are its own (626 has
  six). This is a declared gap, not a silent one.
- `extractXaml` gets a WinUI sibling, `extractWinUi`, with the same dry-run, backup and idempotence behavior. The CLI
  dispatches on `app.stack`.

## What done looks like

- A `winui-app` fixture covers every rule above: each property kind, attached forms, sole-content collapse, an
  existing `x:Uid` reused, `DataTemplate` sites, each staging reason, a Uid collision, and the policy options.
- Running the writer twice changes nothing. A dry run leaves every source byte-identical and opens no backup batch.
- The detection test pins `UseWinUI` to `winui-resw`.
- The full jest suite stays green, and the WPF and JS fixtures are byte-identical.
- A dry run on the 626 Mod Launcher reports files converted, keys, and staged sites with reasons. The total lands near
  its own count of 493 display literals, and every gap has a reason. The real run is 626's own cycle (its L5).

## Outcome

The dry run on the 626 Mod Launcher read it as stack `winui` with adapter `winui-resw`. It wrote nothing in 626.

- **Scope:** a real run would change 27 files. It would write 466 rows under 349 distinct `x:Uid` and stage 26 sites. All 26 staged sites have the reason `uid-collision`.
- **Match with 626's count:** rows plus staged sites equal 492, which is 626's measured `CountAll`, on every file. The plan said 493. We recomputed the count twice and got 492 on today's tree.
- **Keys:** 0 plain `ToolTip` attributes in 626's XAML. 0 of the 466 keys collide with the 179 existing keys.
- **Two writer fixes the dry run found:** the WinUI scan now keeps ALL-CAPS, two-letter and path labels (23 labels in 5 files were lost before). The scan now skips value elements such as `x:Boolean`.
- **One prefix difference:** for `Tools/ToolsPanel.xaml` the default prefix is `ToolsPanel`, and 626 overrides it to `Tools`. `MainWindow.xaml` and `LibraryView.xaml` agree with the default.
- **Safety:** the hashes of 626's 30 XAML files and its `git status` were identical before and after.

The real run is 626's own cycle (its L5). It must set the `Tools` prefix first.
