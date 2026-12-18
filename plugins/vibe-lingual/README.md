# Vibe-Lingual

Localize your app's UI without corrupting its logic.

Most i18n retrofits break two ways: they miss strings hiding in attributes (placeholder, aria-label, title, alt), and they extract things that were never display text in the first place: locale-tagged math, calendar arithmetic, format keys. Vibe-Lingual draws that line. It scans every user-facing string by kind, then runs a backed-up loop that changes only what it should and is safe to run again.

Part of the [Vibe plugin family](https://github.com/estevanhernandez-stack-ed/vibe-plugins). Three stacks have a writer: Next.js App Router, WPF and WinUI 3. Anything else gets an honest `not-yet-implemented`.

## Install

```text
/plugin marketplace add estevanhernandez-stack-ed/vibe-plugins
/plugin install vibe-lingual@vibe-plugins
```

The engine needs Node 20 or later. Claude Code installs the engine's two packages (`@babel/parser`, `jscodeshift`) when it installs the plugin. If an engine command stops with `Cannot find package`, run `npm ci --omit=dev` in the plugin folder.

To run the newest `main` instead of the stable release, clone this repo, run `npm ci --omit=dev` in `plugins/vibe-lingual`, and start Claude Code with `claude --plugin-dir <clone>/plugins/vibe-lingual`.

## Commands

| Command | What it does | Changes your app? |
|---|---|---|
| `/vibe-lingual` | Reads the saved state and recommends the next step | no |
| `/vibe-lingual:scan` | Inventories strings by kind and writes a six-block readiness brief | no |
| `/vibe-lingual:audit` | Next.js only: stack gotchas, per-file readiness, a phased plan | no |
| `/vibe-lingual:localize` | Runs the writer for your stack | yes, with a backup |
| `/vibe-lingual:vitals` | Structural self-test of the plugin install | no |

On a Next.js app the arc is scan, audit, localize. On a WPF or WinUI 3 app it is scan, localize: the audit rules are Next.js rules, so audit stands down.

## Three stacks

| Stack | Detected from | Writer | A converted string becomes |
|---|---|---|---|
| Next.js / React | `package.json` | `next-intl` (App Router) | a `t('key')` call, with the text in `messages/` |
| WPF | a `.csproj` with `<UseWPF>true</UseWPF>` | `wpf-resx` | `{x:Static loc:Strings.Key}`, with the text in `Strings.resx` |
| WinUI 3 | a `.csproj` with `<UseWinUI>true</UseWinUI>` (checked before WPF) | `winui-resw` | an `x:Uid` on the element, with the text in `Resources.resw` |

Every writer has a dry run that writes nothing. Every real run backs up each file it changes into one batch, and `--rollback <batchId>` restores the exact bytes. A second run on a converted app changes no file.

## How it draws the line

- **The scanner owns attribute literals.** ESLint reliably catches JSX text but is noisy on attributes; the scanner detects placeholder / aria-label / title / alt itself.
- **Structural vs presentational Intl.** Locale-tagged math (`'en-US'` in tz-offset arithmetic) is flagged structural and never extracted. Display strings are.
- **XAML: a whitelist, not a guess.** The XAML scanner reads a fixed list of display properties. A binding or any other markup extension is never a site. Font names, class-like tokens and file paths are filtered out; a compound word such as `Re-authenticate` is kept.
- **What a writer cannot convert, it stages.** A staged site stays whole in the source and is listed with its file, line and reason. Nothing is guessed.

## The next-intl writer

Cookie-driven locale (no `/[locale]/` URL routing for preference-based apps), a catalog parity guard (recursive key-path equality, which catches missing and extra keys), a `jsx-no-literals` ratchet flipped per fully-extracted file, the ESM `transformIgnorePatterns` jest patch, and the `timeZone` decision surfaced as a prompt. Writes are routed by confidence: high-confidence files are written with a backup, medium ones are staged for review, low ones are suggested only.

## The WPF writer (`wpf-resx`)

It replaces each display string in the XAML with `{x:Static loc:Strings.Key}`, puts the text in `Properties/Strings.resx`, and writes `Properties/Strings.cs`, the public class those references need. The output builds with `dotnet build` alone; it does not depend on Visual Studio's resource code generator.

- **Settings:** the namespace of the `Strings` class is required. Pass `--clr-namespace`, or set `wpf.clrNamespace` in `.vibe-lingual/config.json`. `projectDir`, `resxDir` and `locales` are optional.
- **Languages:** `--locales fr,de` seeds `Strings.fr.resx` and `Strings.de.resx` with every key. The values start as the source text, marked `TODO translate`.
- **A wrong key is a build error,** not a blank label. Build after every run.
- **An existing `Strings` class is never replaced.** If the project has a `Strings.Designer.cs` or a hand-written `Strings.cs`, the writer leaves it alone and says what that class must hold.

Limits to know before you run it:

- **No live language switch.** `{x:Static}` resolves once, when the XAML loads. A new language applies on the next start. An app that needs a language picker with no restart needs a different pattern, and moving to it later is a second sweep of every converted string ([issue 5](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/5)).
- **The XAML is part of the text.** On RoRoRo, XAML held 480 of the 1,017 keys the finished app needed. The rest was composed in C#, which the writer does not read ([issue 7](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/7)).
- **A `static readonly` collection of resource values keeps the start-up language** ([issue 6](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/6)).
- **No fence tests yet.** The adapter can emit an xUnit parity test and a display-literal ratchet, but no command exposes them in v0.2.0.

## The WinUI 3 writer (`winui-resw`)

It gives each element an `x:Uid`, removes the display attribute from the XAML, and writes the key to `Strings/en-US/Resources.resw`.

- **Naming policy:** `automationId-first` or `generated`, set under `winui` in `.vibe-lingual/config.json`. `uidPrefix` sets a prefix per file.
- **Collisions:** a site whose key would collide stays whole and is staged for hand work. The writer never adds a number.
- **Manifest:** `--manifest <path>` writes the conversion manifest (rows and staged sites).
- **Some files only:** `--only <path>`, repeatable.

Limits: the writer fills the neutral `.resw` only, so each other language needs its own `Resources.resw`. It emits no parity test and no guard. A key that does not match an element shows as empty text at run time, and no build catches that, so look at the converted screens.

## Status

v0.2.0. Each writer was run for real on a real app before this release.

- **WPF, RoRoRo:** 29 XAML files rewritten, 477 keys, 7 sites staged. The app built with 0 errors before and after. The built assembly holds the resources and returns the right text.
- **WPF, a new app:** the window showed English under `en-US` and French under `fr-FR`.
- **WinUI 3, 626 Mod Launcher:** 27 files, 466 keys, 26 sites staged. The app built with 0 errors before and after. 456 of the 466 rows match the key and value of the table that app shipped by hand.
- **Next.js, Celestia3:** the scan gives the same 421 sites as v0.1.1.
- **Rollback** restored every file on both desktop apps.

The record is in [docs/dogfood](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/tree/main/docs/dogfood). Not yet proven: WinUI text at run time, and a full run through the skills in a live session.

## Privacy

The engine reads your source files on your machine and writes only inside your app's folder. It makes no network calls. There is no telemetry.

- **Local logs.** The skills append one line per command to `~/.claude/plugins/data/vibe-lingual/sessions.jsonl` and note rough spots in `friction.jsonl` beside it. A line holds the command, the time, the app folder's name and the outcome. The files stay on your machine; `/vibe-lingual:evolve-lingual` reads them.
- **Translation.** On a Next.js app, the translate step can use the LLM client your app already has, with your app's own key. That sends the source strings to your provider. With no client, the keys are marked untranslated. On WPF, drafts are written in the Claude session you are in, and only when you ask. The plugin has no key and no service of its own.

## License

MIT. Copyright 626Labs LLC.
