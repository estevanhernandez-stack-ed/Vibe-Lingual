---
name: first-run-setup
description: Internal SKILL invoked on first invocation of /vibe-lingual:localize in a target app (or directly when the user says "set up vibe-lingual", "init vibe-lingual"). Captures the detected stack + framework + the matched adapter, then the settings that stack needs (on Next.js the timeZone, dual-locale, locales and catalog layout; on WPF the Strings namespace, project folder and cultures; on WinUI 3 the x:Uid policy and prefixes) and writes .vibe-lingual/config.json. Idempotent — re-runnable to refresh a stale capture. Read-only on source.
---

# first-run-setup (internal)

Capture the per-app localization config the `localize` loop reads, ONCE, on first run — so the mutating loop doesn't re-derive the framework, re-resolve the adapter, or re-ask the soft decisions every time. Idempotent: re-running refreshes a stale config (e.g. after the app installed next-intl, or the language list changed).

This SKILL is read-only on source. It writes exactly one file: `.vibe-lingual/config.json` in the target app.

## When it runs

- Automatically, the first time `/vibe-lingual:localize` is invoked in an app with no `.vibe-lingual/config.json`.
- Directly, when the user says "set up vibe-lingual" / "init vibe-lingual" / `/vibe-lingual:first-run-setup`.
- Re-run any time to refresh — it never destroys catalogs or source, only the config capture.

## Inputs

- The target app root (cwd or a path argument).
- The detection result from the engine (`node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" detect <appRoot>`; see "Running the engine" in the guide), which already carries the stack + framework + routerType + Turbopack + SSR files + the existing-i18n map (language list + locale pref). On a WPF or WinUI app it also lists the `.csproj` files and the existing `.resx` or `.resw` files.

## What it captures (→ `.vibe-lingual/config.json`, validates against `schemas/config.schema.json`)

| Field | Source | Notes |
|---|---|---|
| `stack` | detection (`app.stack`) | `js` / `wpf` / `winui`. |
| `framework` | detection | `next-intl` / `react-i18next` / … / `none`. Always `none` on `wpf` and `winui`. |
| `adapter` | registry (`resolveAdapter`) | `next-intl`, `wpf-resx` or `winui-resw` when an implemented adapter claims the app; else `not-yet-implemented` (localize will refuse to mutate). |
| `routerType` | detection | `app` / `pages` / `unknown`. |
| `sourceLocale` | interview / default | The catalogs' source-of-truth locale (always generated first). Default `en`. |
| `locales` | reused list / interview | The UI locale set. Reuse a detected `SUPPORTED_LANGUAGES`-shaped list rather than generating a parallel one. |
| `messagesDir` | interview / default | Catalog dir. Default `messages`. |
| `catalogLayout` | default | `split-by-namespace` (cowpath default) or `flat`. |
| `cookieName` | default | The UI-locale cookie. Default `NEXT_LOCALE`. |
| `existingLanguageList` | detection | The app-owned list (file + symbol + codes) to reuse for the picker. |
| `decisions.timezone` | interview (REQUIRED if date sites) | `client-browser-zone` / `ssr-explicit-zone` / `mixed`. Surfaced, never auto-picked. |
| `decisions.dualLocale` | interview | `separate` / `lockstep`. Surfaced when the app already controls a content/output locale. |
| `decisions.htmlLang` | interview | `yes` / `defer`. |

The rows from `locales` to `decisions.htmlLang` are for the `js` stack. On `wpf` and `winui`, write `stack`, `framework: "none"`, `adapter`, `routerType: "unknown"` and `sourceLocale`, leave those rows out, and capture the stack's own block:

**`wpf` block** (read by `extract` when the matching flag is absent):

| Field | Source | Notes |
|---|---|---|
| `wpf.clrNamespace` | the app's `.csproj` + confirm | REQUIRED before an extract. The namespace of the `Strings` class: `<RootNamespace>.Properties`. `RootNamespace` is the value in the `.csproj`, or the project file's name when it is not set. Show the value and ask the user to confirm it. |
| `wpf.projectDir` | detection | The folder of the app's `.csproj`, relative to the app root. When detection lists several projects, the app is the one with `<UseWPF>true</UseWPF>` and `<OutputType>WinExe</OutputType>`; ask when that does not settle it. Leave out when the project is at the root. |
| `wpf.resxDir` | default | `Properties`. |
| `wpf.locales` | interview | The cultures to seed, for example `["fr", "de"]`. May be empty. |

**`winui` block:**

| Field | Source | Notes |
|---|---|---|
| `winui.uidPolicy` | interview / default | `automationId-first` (default) or `generated`. |
| `winui.uidPrefix` | interview | Optional. A map from a XAML path (relative to the app root, forward slashes) to its Uid prefix. Ask only when the user wants a prefix other than the file's base name. |
| `winui.resw` | detection | The neutral `.resw`, relative to the app root. Leave out to use the detected `Strings/en-US/Resources.resw`. |

## Workflow

1. `session-logger` start. Resolve the app root; confirm a `package.json` at the root or a `.csproj` at or below it (else exit cleanly — not a recognized stack).
2. Run `detect`. Resolve the adapter. If no implemented adapter claims the app, still write the config with `adapter: "not-yet-implemented"` (so the router + localize can report cleanly) and tell the user which apps the plugin can change: Next.js App Router, WPF and WinUI 3.
   - **On `wpf` or `winui`:** capture that stack's block from the tables above, then go to step 5. Steps 3 and 4 are for the `js` stack. The WPF question about a live language switch belongs to `localize`, which asks it before every first extract; do not record an answer here.
3. Reuse the detected language list for `locales` when present; otherwise ask for the target locale set (or default to `[sourceLocale]`).
4. Surface the decisions that apply — the REQUIRED `timezone` one (when presentational date sites exist), `dual-locale` (when a content/output locale pref exists), `html-lang` (when an App Router layout exists). Use AskUserQuestion. Record answers; leave unanswered ones `null` (localize will gate on the REQUIRED one).
5. Write `.vibe-lingual/config.json` (atomic) with `schemaVersion: 1` + `capturedAt`. Validate against the schema before surfacing success.
6. `session-logger` terminal.

## Rules

- Idempotent. Re-running refreshes the config; it never touches catalogs or source.
- Read-only on source. The only write is `.vibe-lingual/config.json`.
- Never auto-resolve the REQUIRED timeZone decision — capture it as `null` if unanswered and let localize gate.
- No secrets. The config records detection + decisions only, never an API key.
- Keep what is already there. When `.vibe-lingual/config.json` exists, change only the fields this run captured. An app may hold a hand-written `wpf` or `winui` block with nothing else in the file; the engine reads that block on its own.
