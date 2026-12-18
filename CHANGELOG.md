# Changelog

All notable changes to vibe-lingual are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The plugin ships from `plugins/vibe-lingual/`.

## [0.2.0] — 2026-12-17

Two new stacks: WPF and WinUI 3. Each writer ran for real on a real app before this release, and the app built before and after. The record is in `docs/dogfood/v0.2.0-real-runs-2026-12-17.md`.

### Added

- **WPF.** `scan` reads XAML. `localize` replaces each display string with `{x:Static loc:Strings.Key}`, puts the text in `Properties/Strings.resx`, and seeds one `Strings.<culture>.resx` for each culture in `--locales`.
- **The WPF writer writes the public `Strings` class** as `Properties/Strings.cs` and keeps it in step with the catalog on every run. The output builds with `dotnet build` alone. An existing `Strings.Designer.cs` or hand-written `Strings.cs` is never replaced; the run says what that class must hold.
- **WinUI 3.** `localize` gives each element an `x:Uid`, removes the display attribute, and writes the key to `Resources.resw`. Flags: `--uid-policy`, `--manifest`, `--only`. A site whose key would collide is staged, never numbered.
- **WPF settings in `.vibe-lingual/config.json`.** A `wpf` block holds `clrNamespace`, `projectDir`, `resxDir` and `locales`. A flag beats the config.
- **The skills cover all three stacks.** `scan`, `localize`, `first-run-setup`, the router and the guide have the steps for WPF and WinUI 3. `localize` asks about a live language switch before a WPF extract.
- `audit` stands down on a WPF or WinUI 3 app with a message that says why. Its rules are Next.js rules.
- A changelog, a root README, a LICENSE file and a listing icon.
- CI runs the engine's test suite on Ubuntu and Windows, on Node 20 and 22. Before, it ran only the static check.

### Fixed

- **WPF output did not compile (canary only).** The WPF writer on `main` after 0.1.1 referred to a `Strings` class that nothing wrote. On RoRoRo the build went from 0 errors to 29. No release carried that writer. See "Added".
- **A desktop app with an `App/` or `Pages/` folder was read as a Next.js app.** Windows matches those names without regard to case. `app/` and `pages/` now count as a JS signal only beside a `package.json`.
- **The XAML scanner dropped compound words** such as `Re-authenticate` and `Read/Write`. A filter read them as class tokens ([#4](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/4)).
- **Engine commands in the skills failed outside the plugin folder.** The skills said `node engine/cli.mjs`, a path that exists only inside the plugin. Every command now uses the plugin root, and each command file states its real value.

### Changed

- `wire` on a WPF app no longer tells you to set Visual Studio's `PublicResXFileCodeGenerator`. `dotnet build` never runs it.
- The config schema no longer requires `messagesDir`, which only the next-intl writer uses.

### Known limits

- **WPF output cannot change language while the app runs.** `{x:Static}` resolves once. A new language applies on the next start ([#5](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/5)).
- **A `static readonly` collection of resource values keeps the start-up language** ([#6](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/6)).
- **A XAML sweep is part of the text.** On RoRoRo, XAML held 480 of the 1,017 keys the finished app needed. Neither desktop writer reads C# ([#7](https://github.com/estevanhernandez-stack-ed/Vibe-Lingual/issues/7)).
- The WinUI writer fills the neutral `.resw` only and emits no parity test or guard. The WPF adapter can emit both, but no command exposes them yet.
- WinUI text at run time is not yet proven on a real app.

## [0.1.1] — 2026-10-16

### Fixed

- **A slash command now loads its skill.** `commands/<x>.md` hid `skills/<x>/SKILL.md` of the same name, so `/vibe-lingual:scan`, `:audit`, `:localize` and `:vitals` ran with a one-line wrapper and no instructions. Each wrapper now tells the agent to read the skill file first.

### Added

- CI runs a static check on frontmatter, command shadowing and the version pair.

## [0.1.0] — 2026-06-21

First release. `scan`, `audit` and `localize` for the Next.js App Router with next-intl: a string inventory by kind, a six-block readiness brief, five retrofit rules, and a confidence-routed extract with per-file backups, a rollback, a catalog parity guard and a `jsx-no-literals` ratchet. Proven on Celestia3.
