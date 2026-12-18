---
name: localize
description: This skill should be used when the user says "/vibe-lingual:localize", "localize my app", "extract my strings to next-intl", "move my XAML strings to resources", "wire up i18n", or wants to run the mutating localization loop. Reads inventory.json and the matched adapter. On a Next.js app it also reads audit.json and runs extract -> wire -> translate -> guard with confidence routing (high auto-write+backup / medium stage / low inline-only). On a WPF app it writes x:Static references, Strings.resx and the public Strings class. On a WinUI 3 app it writes x:Uid keys and Resources.resw. Every run is backed up, reversible, and safe to run again. Mutates the target.
---

# /vibe-lingual:localize — the mutating loop

Load `vibe-lingual:guide` first for the i18n-retrofit persona and posture.

This is the final step of the arc, and the ONLY one that touches source.

## Which loop runs

Read `app.stack` in `.vibe-lingual/state/inventory.json` first. It decides everything below.

| `app.stack` | Writer | Follow |
|---|---|---|
| `js` or absent | `next-intl` (Next.js App Router) | this skill from "Prerequisites" to "Banner template" |
| `wpf` | `wpf-resx` | "The WPF loop" near the end. Skip the JS sections. |
| `winui` | `winui-resw` | "The WinUI 3 loop" near the end. Skip the JS sections. |

Engine commands use the plugin root. See "Running the engine" in the guide.

## The JS loop

It runs the five-phase loop — **extract → wire framework → translate → wire-to-locale → guard** — driving the deterministic engine for the mechanical work and surfacing the soft decisions (timeZone, dual-locale) as interview gates. Confidence-routed like the sibling `/vibe-prompt:remediate` and `/vibe-sec:fix`: high-confidence files auto-write (backed up first), medium stages for review, low is a suggestion only. Every write is reversible by timestamped batch.

## Prerequisites

| Input | Required | Notes |
|---|---|---|
| `.vibe-lingual/state/inventory.json` | REQUIRED | Produced by `/vibe-lingual:scan`. The string-site source of truth. |
| `.vibe-lingual/state/audit.json` | REQUIRED on `js` | Produced by `/vibe-lingual:audit`. Its readiness GATES auto-write (blocked files never get written) and its REQUIRED timeZone decision gates the date surface. Not used on `wpf` or `winui`: there is no audit for those stacks. |
| `.vibe-lingual/config.json` | OPTIONAL | Produced by `/vibe-lingual:first-run-setup`. Carries the framework + adapter + resolved decisions. Absent → run first-run-setup first (the loop invokes it). |
| A matched adapter | REQUIRED | The registry must resolve an implemented adapter: `next-intl` (App Router), `wpf-resx` or `winui-resw`. A non-match means localize REFUSES to mutate and reports `not-yet-implemented` cleanly (KTD-3). |

If `inventory.json` is missing, tell the user to run `/vibe-lingual:scan` first, and exit. On `js`, if `audit.json` is missing, tell the user to run `/vibe-lingual:audit` first, and exit. Never re-scan or re-audit from inside localize.

## Flags (JS loop)

`--dry-run` and `--rollback` work on every stack. The other flags in this table are for the JS loop. The WPF and WinUI loops list their own flags.

| Flag | Effect |
|---|---|
| `--dry-run` | Plan + route every file, write NOTHING. The preview gate — run this first on any real app. |
| `--rollback <ISO-timestamp>` | Restore a prior backup batch (exact byte-for-byte) AND prune the restored files from the extract ledger + staged manifest so they are re-extractable (no stale `skipped-done`). Accepts the raw ISO timestamp or the safe batch id. |
| `--stage-all` | Route every file to staging regardless of confidence (the cautious first pass — even high-confidence files stage). Backed by the engine (`extract … --stage-all`); a blocked file still stays inline-only (the audit gate wins over force-stage). |
| `--apply-staged <file>` | Promote a previously-staged rewrite (the LIVE rel path, e.g. `src/components/Card.tsx`) from the staged mirror to live source, after the user reviewed it. Backed by the engine (`extract … --apply-staged <file>`): backup live (+ its collateral test) → write live → merge the staged catalog into the live catalog → ledger → drop the staged entry. Reversible by batch. |
| `--phase <name>` | Run a single phase only (`extract` / `wire` / `translate` / `wire-to-locale` / `guard`). Default runs the whole loop. |

## The confidence routing (KTD-2 + per-SITE routing, BUG-3)

Confidence is routed **per SITE, not per file** (Phase-3 BUG-3). The OLD model routed the whole file by its **most-cautious** site — one low-confidence site (a long interpolated toast, a date needing the timeZone decision) sank a heavy file with dozens of clean high sites to inline-only, extracting NOTHING. The NEW model partitions a file's sites by confidence and routes each tier: the file's HIGH sites extract while only its genuinely-ambiguous (low) sites stay inline. The file's reported `confidence` is still the most-cautious aggregate (banner-honest), but it no longer GATES the whole file — the route is driven by the **highest tier present**.

| Site tier present | File route | What happens |
|---|---|---|
| **any high site** | **auto-write** | Backup FIRST → codemod rewrites the live source for **the high sites only** → their keys merged into the catalog (atomic) **into the app's existing layout** (see below). Medium/low sites in the same file are left INLINE. Recorded in the extract ledger. |
| **no high, any medium** | **stage** | The medium sites' rewrite + catalog are written to `.vibe-lingual/localize/staged/<file>` for review; a `staged-manifest.json` entry records the read-back contract. Live source UNTOUCHED. Promote with `--apply-staged <live-rel-path>` once reviewed. Low sites stay inline. |
| **only low sites** | **inline-only** | A suggestion surfaced in the banner. No write at all. |
| **blocked** (audit readiness) | **inline-only** | A firebase-admin SSR file or an unhandled dynamic-route glob NEVER auto-writes, regardless of confidence. The block reason is surfaced. |

**Partial extraction is represented honestly.** A file where some sites extracted and some stayed inline reports `fullyExtracted: false`, `sitesWritten`, `sitesInline`, and an `inlineSites[]` list (line/kind/text/confidence per left-behind site). The run summary carries `partial` (count of partially-written files), `sitesInline` (total still-inline frontier), and **`ratchetableFiles`** (the guard's input — only auto-written, FULLY-extracted files).

## Catalog layout — match what the app already has

next-intl loads catalogs in one of two shapes, and the engine **writes into whichever the app already uses** (the run-report's `catalogLayout` per result tells you which):

- **flat** — `messages/<locale>.json`, ONE file per locale keyed by namespace at the top level (`{ "Greeting": { "welcomeBack": "…" } }`). This is the cowpath/Celestia3 shape **and exactly what the wired `request.ts` template imports** (`messages/${locale}.json`). New keys are merged UNDER the namespace inside that file; sibling namespaces are left untouched.
- **split** — `messages/<locale>/<NS>.json`, one file per namespace holding a flat key→text map.

The engine detects a pre-existing `messages/<locale>.json` (flat) or `messages/<locale>/` dir (split) and writes into it; **only when no catalog exists yet does it default to split**. This closes the runtime-breaking gap the Celestia3 dogfood found: on a flat-wired app, writing a parallel `messages/<locale>/<NS>.json` produces a catalog `request.ts` never reads, so every `t()` key resolves to `MISSING_MESSAGE`. Promotion (`--apply-staged`) honors the same live layout. If you wire a fresh app flat, the catalogs the loop writes will match `request.ts` automatically.

## Backup + rollback (load-bearing order)

Every auto-write batch creates a timestamped backup batch at `.vibe-lingual/localize/backup/<batchId>/` mirroring the source tree, with a `manifest.json` mapping each backup to its source. **The order is always: backup → write source → merge catalog → ledger entry.** A mutation that skipped the backup is the one bug the backup module exists to make impossible. `--rollback <timestamp>` restores every file in a batch to its exact original bytes (CRLF, trailing newlines, the original quote style — all verbatim). The codemod's recast pass normalizes formatting; rollback undoes that too.

**Rollback also keeps engine state coherent.** Restoring a file to its pre-extract bytes makes the extract ledger's `written` entry a lie — left in place, the next extract would report `skipped-done` and silently refuse to re-localize the rolled-back file. So rollback **prunes the restored files from the extract ledger (and any staged-manifest entries)**; the return carries `ledgerPruned[]` / `stagedPruned[]`. As a belt-and-suspenders for out-of-band reverts (a `git checkout` or manual edit that never went through `--rollback`), extract re-verifies each ledger-`written` file against the source: if the next-intl markers (`useTranslations`/`getTranslations`/`useFormatter`/the `next-intl` import) are gone, the ledger entry is treated as stale and the file is re-extracted. A rolled-back file is always re-localizable.

**Rollback cleans up created catalogs too.** A catalog the batch CREATED (one that did not exist before the run) has no prior bytes to restore — restoring only the source would leave a dangling namespace catalog (an orphan `messages/<locale>/<NS>.json`, or a stray namespace block in a flat file the run created). So rollback **deletes the catalogs the batch created** and reports them in `catalogsRemoved[]`; a catalog that existed BEFORE the run is restored to its exact prior bytes (and reported as restored, never deleted). After a rollback the repo carries no half-localized catalog state.

## Workflow

### 1. Read state + resolve the adapter

Invoke `session-logger` (sentinel start). Read + validate `inventory.json` against `inventory.schema.json` and `audit.json` against `audit.schema.json`. If either is missing/invalid, instruct the user to (re-)run the upstream command and exit. Read `config.json` if present; if absent, hand off to `first-run-setup` to capture the framework + adapter + decisions, then continue.

Resolve the adapter via the registry (`engine/adapters/index.mjs` → `resolveAdapter(detection)`); `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" wire <appRoot>` prints the matched adapter and its wiring plan. If `status !== 'ready'` (no implemented adapter), STOP: surface the `not-yet-implemented` report naming the detected framework, friction-log `adapter-not-implemented`, and exit WITHOUT mutating anything. The JS loop mutates next-intl App Router apps only.

### 2. Gate on the REQUIRED decisions

Before any date-surface work, the audit's REQUIRED `timezone` decision must be answered (in `config.json.decisions.timezone` or via an interview gate here). If unanswered AND the inventory has presentational date sites, use AskUserQuestion to surface the choice with the audit's recommendation (`mixed` — browser zone for client-local dates, explicit zone for SSR dates). Do NOT auto-pick — a wrong global tz shifts dates by a day for distant viewers. Surface `dual-locale` (separate vs lockstep) the same way when the app already declares a content/output locale. Record the answers to `config.json`.

### 3. Dry-run preview (default first move on a real app)

Run the engine in dry-run to route every file without writing:
```bash
node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" extract <appRoot> \
  --inventory <appRoot>/.vibe-lingual/state/inventory.json \
  --audit <appRoot>/.vibe-lingual/state/audit.json \
  --dry-run
```
Present the routing plan: how many files auto-write / stage / inline / blocked, and the key count. Get the user's go before the real run (unless they passed an explicit non-preview flag).

### 4. Extract (the codemod, confidence-routed)

Run the same command without `--dry-run`. The engine, per file in descending-density order:
- skips files already written (the ledger — resumability) or that the codemod reports unchanged (idempotency);
- routes by confidence: **auto-write** (backup → rewrite → merge catalog → ledger), **stage**, or **inline-only**;
- honors audit readiness — **blocked files are never auto-written**.

Catalogs are MERGED, never clobbered: existing keys survive (a human-edited translation is never stomped), new keys are added, and the write is atomic (temp + rename) so a crash never leaves a half-catalog. Capture the run-report JSON (it carries the backup batch id — note it for rollback).

### 5. Wire the framework

Emit the next-intl wiring set (modeled byte-for-byte on the cowpath):
```bash
node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" wire <appRoot> [--locales <reused-list>] [--source-locale en]
```
The `WiredFileSet` carries: `request.ts` (AVAILABLE-list guard + try/catch source-locale fallback — a selected-but-missing catalog never crashes the request), `locale-cookie.ts` (the single cookie-name source), the layout `<NextIntlClientProvider>` mount patch, the `next.config` `createNextIntlPlugin` patch, and **the jest config patch** — which does two things: injects the `transformIgnorePatterns` ESM allowlist (next-intl 4.x is ESM-only — the existing suite breaks on first run without it) AND adds `<rootDir>/.vibe-lingual/` to `testPathIgnorePatterns` so jest never globs the plugin's own per-file backups (which mirror `*.test.tsx` copies and would fail as bare, pre-wrap suites — the Celestia3 dogfood found this). Reuse a detected language list (e.g. `SUPPORTED_LANGUAGES`) for the UI locale set; model UI locale SEPARATELY from any content/output locale. Apply the new files + patches with the same backup discipline as extract.

### 6. Translate (draft the catalogs)

For each target locale beyond the source: draft the catalog by translating the source-locale keys. **Use the app's own configured LLM where one is available** (detected during scan/setup — the app already has an LLM client and a key) — never ship a vibe-lingual API key, never call an external service of our own. When no app LLM is available, **mark the keys** untranslated (write the source string with a `// TODO: translate` companion or a `_meta.untranslated` marker the parity test tolerates) and tell the user which locales need a human/automated pass. The source catalog (`en`) is always generated first so the AVAILABLE-list fallback always has a target (the anonymous-SSR-viewer case).

### 7. Wire-to-locale + html-lang

Mirror the UI locale → cookie + `router.refresh()`, guarded by a cookie-difference check (avoid refresh loops). Document the one-render cookie lag on fresh login (it is NOT a bug — the cookie is set client-side, so the first paint may render one frame in the source locale). If the `html-lang` decision is `yes`, update the root layout `<html lang="en">` → `lang={locale}` (async layout + `getLocale()`).

### 8. Guard (the ratchet + parity)

Emit the two guards:
- **Parity test** — `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" parity <appRoot> --messages <dir>` verifies recursive key-path parity across catalogs (catches BOTH missing AND extra keys). Write the `emitParityTest` output into the app's test suite. This is the single highest-value reusable guard.
- **jsx-no-literals ratchet** — flip `react/jsx-no-literals` to `error` per **FULLY-extracted file ONLY**. With per-site routing a written file may be PARTIAL (its low sites are still inline literals) — ratcheting it would turn the build red. Feed the guard emitter **`summary.ratchetableFiles`** (auto-written files with `fullyExtracted === true`), never the raw `written` list. The emitter globs dynamic-route segments with `*` (never the literal `[param]`, which silently never matches) and self-verifies via `eslint --print-config`.

### 9. Test-harness collateral (engine-driven)

Adding next-intl hooks to a component breaks its EXISTING tests — they now need a `NextIntlClientProvider` wrapper. This is **handled by the extract engine, not by hand** (the cowpath called it mechanical/automatable): for every auto-written component the engine discovers its tests (`<Base>.test.tsx` / `.spec.tsx`) — a sibling, a same-dir `__tests__/`, **OR any ancestor `__tests__/` up to the app root** (the project-root `src/__tests__/` convention many apps use; Celestia3 keeps 93 suites there) — **backs them up INTO the same batch** (so `--rollback` returns the repo to a coherent pre-localize state — component AND test both restored), and provider-wraps it (`<NextIntlClientProvider locale="en" messages={{}} timeZone="UTC">` around each `render(...)`). The same happens on `--apply-staged` promotion.

The wrap is **per render call, not per file**: a test with N `render()` calls (one per `test()` block — the dominant React Testing Library pattern) gets ALL N wrapped, so no bare render of the now-i18n'd component is left to throw `No intl context found` and turn the suite red. The counts in `summary.collateralTestsWrapped` / `collateralTestsNeedManualWrap` are therefore render-call totals, and a per-edit `wrappedCount` / `needsManualWrap` is on each `testEdits[]` entry.

Read the run-report's `collateralTests[]` (per result) and `summary.collateralTests` / `collateralTestsWrapped` / `collateralTestsNeedManualWrap`. If `collateralTestsNeedManualWrap > 0`, one or more `render()` calls took a **non-JSX argument** (`render(ui)`, `render(buildUI())`) the engine cannot wrap as JSX without breaking it — those calls are left intact and the edit's `reason` says so; surface them so the user wraps them by hand. A file can be BOTH changed (some renders wrapped) AND still report a manual count (others bare) — the banner must warn even when the file changed. The test is still backed up either way, so rollback stays coherent.

**The wrapper seeds real messages + a non-throwing fallback (Celestia3 dogfood fix).** next-intl 4.x does NOT echo a missing key — an unresolved `t('foo')` THROWS `MISSING_MESSAGE` and turns the wrapped test red, the exact failure the wrap exists to prevent. So the engine seeds the provider's `messages` with the namespace block it just extracted (the component's own `t()` keys resolve to the real source strings, keeping existing `getByText` assertions intact) AND adds `onError={() => {}}` + `getMessageFallback={({ key }) => key}` so any key outside the seeded set degrades to the key string instead of throwing. You only hand-fill messages for a sibling namespace a render also needs.

### 10. Confirm + banner

After the loop, run the app's test suite if present — a passing suite is the truth, not the structural-green of our own engine. Render the banner (≤ 20 lines): files written/staged/inline/blocked, keys written, the backup batch id (for rollback), and the next move. Post-flight: `session-logger` terminal entry.

## Banner template

```
═══ Vibe-Lingual localize ═══
App:        <appRoot>   Adapter: next-intl (App Router)

Extract:    <w> written (<p> partial) · <s> staged · <i> inline-only · <b> blocked · <k> keys
            <si> site(s) left inline (low-confidence frontier — date/interpolated)
Tests:      <ct> co-located test(s) — <cw> provider-wrapped, <cm> need a manual wrap
Wired:      request.ts · locale-cookie.ts · provider · next.config · jest ESM patch
Catalogs:   messages/en/*.json (source) · <N> locale(s) drafted, <M> marked untranslated
Guard:      parity test emitted · jsx-no-literals ratcheted on <g> fully-extracted file(s)

Backup batch: <batchId>   (rollback: /vibe-lingual:localize --rollback <batchId>)
Staged:       <staged-count> file(s) in .vibe-lingual/localize/staged/ — review then
              --apply-staged <live-rel-path> (e.g. src/components/Card.tsx)

Next: review staged files, run your test suite, then translate the marked locales.
```

## The WPF loop (`wpf-resx`)

For an inventory with `app.stack: "wpf"`. The writer replaces each display string in the XAML with `{x:Static loc:Strings.Key}`, puts the text in `Strings.resx`, and writes the public `Strings` class those references need. There is no audit step, no confidence routing and no staging folder: a site is converted, or it is left whole and listed as staged.

### 1. Ask about a live language switch. Do this first.

Ask the user, with AskUserQuestion: **must the app change language while it is running, without a restart?**

- **No, a restart is fine.** Go on. Tell the user to say so next to the language setting.
- **Yes.** Stop and explain before any write. `{x:Static}` resolves once, when the XAML loads, so this output cannot change language live. A live switch needs a markup extension over a source that raises change events, and vibe-lingual v0.2.0 does not write one. RoRoRo took this output for 480 strings, then added a language picker, and had to sweep every reference a second time. The user can still choose to run the extract now and sweep again later. That is their decision, made with this cost in view. Never choose for them.

### 2. Get the settings

The writer needs these. Read `wpf` in `.vibe-lingual/config.json` first; ask only for what is missing, then save the answers there (see `first-run-setup`).

| Setting | Flag | Meaning |
|---|---|---|
| `clrNamespace` | `--clr-namespace` | REQUIRED. The namespace of the `Strings` class. Use `<RootNamespace>.Properties`, where `RootNamespace` is the value in the app's `.csproj`, or the project file's name when the `.csproj` does not set it. A wrong value does not compile. |
| `projectDir` | `--project-dir` | The folder of the app's `.csproj`, relative to the app root. Needed when the project is not at the root (for example `src/MyApp`). |
| `resxDir` | `--resx-dir` | The catalog folder inside the project. Default `Properties`. |
| `locales` | `--locales fr,de` | Cultures to seed. Each gets `Strings.<culture>.resx` with every key. |

A flag beats the config. With no namespace in either place the engine stops with exit code 2.

### 3. Dry run

```bash
node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" extract <appRoot> \
  --inventory <appRoot>/.vibe-lingual/state/inventory.json \
  --dry-run
```

Add the flags from step 2 when the config does not hold them. A dry run writes nothing: no source, no catalog, no backup. Show the user the summary line and these fields of the JSON it prints:

- `filesChanged` and `entriesAdded`: how many XAML files and catalog keys a real run would make.
- `staged[]`: each site the writer will not convert, with `file`, `line`, `text` and `reason`. List them all. They are hand work.
- `accessor`: `would-write`, or `skip` with a `reason` and a `note`. If it is `skip`, read the note to the user now (see step 5).

Get the user's go before the real run.

### 4. Real run

The same command without `--dry-run`. In order, the writer:

1. Backs up each XAML file it will change into one batch, then rewrites it. A display attribute becomes `{x:Static loc:Strings.<Key>}`. Text that is the only content of an element with a text property (a `TextBlock`, a `Button`) moves into that property. The root element gets `xmlns:loc="clr-namespace:<clrNamespace>"` once.
2. Merges the new keys into `<projectDir>/<resxDir>/Strings.resx`. Existing keys and values stay.
3. Seeds each culture in `locales`: `Strings.<culture>.resx` gets every missing key with the source text as its value and the comment `TODO translate`. A translated value is never overwritten.
4. Writes `<projectDir>/<resxDir>/Strings.cs`, the public class with one member for each key.

Note the `batchId` in the output. It is the handle for rollback.

### 5. Check the `Strings` class

`{x:Static}` needs a public class named `Strings`. Read `accessor` in the output:

- **`written` or `unchanged`:** the writer owns `Strings.cs` and keeps it in step with the catalog on every run. Tell the user not to edit it by hand.
- **`skip`, reason `designer-class-exists`:** the project has a `Strings.Designer.cs`. The writer left it alone. That class must be public and must hold every key. Visual Studio's default generator makes it internal, and `dotnet build` never runs the generator that updates it. The simplest fix is to delete the designer file and its `<Generator>` entry in the `.csproj`, then run the extract again so the writer makes `Strings.cs`. Ask before you delete anything.
- **`skip`, reason `hand-written-class`:** a `Strings.cs` exists that vibe-lingual did not write. It must declare a public static member for every key in the XAML. The writer will not touch it.
- **`skippedKeys` is not empty:** those catalog keys cannot be C# member names. They were in the catalog before the run. Code reads them with `Strings.Get("key")`.

An old-style (non-SDK) project does not pick up new `.cs` files on its own. Add `<Compile Include="Properties\Strings.cs" />` to its `.csproj`.

### 6. Build

Run `dotnet build` on the app project and show the result. This is the check that matters: a reference to a key with no member is a build error (`MC3011`), not a blank label. If the build fails, show the errors and offer the rollback. Do not call the run done on the writer's own summary.

### 7. The culture at start-up

`node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" wire <appRoot>` prints the wiring plan as JSON. The entry in `files` whose path ends with `CultureBootstrap.cs.snippet` shows the two lines that select the UI culture. They must run before any window is made. Show the snippet and ask where the app's start-up code is. Write the lines only with the user's go; this is the one hand edit to C# in the loop.

### 8. Translate

The writer seeds the culture files; it does not translate. When the user asks, draft the values in `Strings.<culture>.resx` in this session, one `<value>` at a time. Never change a key, and never touch `Strings.resx` values while you translate. The comment `TODO translate` marks what is still source text; remove it from an entry when its value is translated.

### 9. Say what is not done

End with these, in plain words:

- **Staged sites** are still literal text in the XAML. Give the count and the list.
- **A sentence split across `Run` elements** is converted in pieces: each `Run` gets its own key, and loose text between them is staged. Word order differs between languages, so join such a sentence by hand into one key with placeholders.
- **Text composed in C#** was not read. View-model properties, messages built at catch sites and formatters stay in the source language. On RoRoRo this was more than half of the final key count.
- **A `static readonly` collection filled with `Strings.Key` values** keeps the start-up language. Store the keys and call `Strings.Get(key)` when the text is shown.
- **No fence tests were written.** The adapter can emit an xUnit parity test and a display-literal ratchet, but v0.2.0 has no command for them.

### Rollback and re-runs

- **Rollback:** `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" extract <appRoot> --rollback <batchId>` restores every XAML file and catalog to its exact bytes, and removes the catalog files and the `Strings.cs` that the run created. An empty `Properties` folder can remain.
- **A second run changes nothing.** A converted attribute is a markup extension, so the scanner no longer sees it. Run `/vibe-lingual:scan` again after new UI work, then this loop: only the new strings move.

### WPF banner

```
═══ Vibe-Lingual localize (WPF) ═══
App:        <appRoot>   Writer: wpf-resx

Extract:    <f> XAML file(s) rewritten · <k> key(s) added (<t> total) · <s> site(s) staged
Catalog:    <projectDir>/Properties/Strings.resx   Cultures seeded: <list or none>
Class:      Properties/Strings.cs <written | unchanged | NOT written: reason>
Build:      dotnet build <passed | FAILED: n errors>

Backup batch: <batchId>   (rollback: /vibe-lingual:localize --rollback <batchId>)
Language:     a change applies on the next start (x:Static). No live switch.
Not done:     <s> staged site(s) · text composed in C# · translation of <list>

Next: convert the staged sites by hand, then translate the seeded culture files.
```

## The WinUI 3 loop (`winui-resw`)

For an inventory with `app.stack: "winui"`. WinUI localizes through `x:Uid`: the element gets one `x:Uid`, the display attribute is removed from the XAML, and the resource loader applies every key named `<Uid>.<Property>` from `Resources.resw`. Keys belong to an element, so two elements never share a key. There is no audit step and no confidence routing.

### 1. Settings

Read `winui` in `.vibe-lingual/config.json`; ask only for what the user wants to change, and save it there.

| Setting | Flag | Meaning |
|---|---|---|
| `uidPolicy` | `--uid-policy` | `automationId-first` (default): a literal `AutomationId` with no dot and no space becomes the Uid, else a generated one. `generated`: always generated, as `<prefix><Thing>`, where `<Thing>` is the element's `x:Name` or the first three words of its text. An `x:Uid` the element already has is always kept. |
| `uidPrefix` | config only | A map from a XAML path (relative to the app root, forward slashes) to its prefix. Default prefix: the file's base name without a final `View`, `Dialog`, `Page` or `Window`. |
| `resw` | config only | The neutral `.resw`, relative to the app root. Default: the detected `Strings/en-US/Resources.resw`. |

### 2. Dry run, with the manifest

```bash
node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" extract <appRoot> \
  --inventory <appRoot>/.vibe-lingual/state/inventory.json \
  --dry-run --manifest <appRoot>/.vibe-lingual/state/winui-manifest.json
```

A dry run leaves every source file byte-identical and opens no backup. The summary line gives the files that would change, the keys, and the staged sites by reason. The manifest lists every key with its literal, file, line and property. Show the user the staged sites grouped by reason:

| Reason | Meaning |
|---|---|
| `uid-collision` | Two elements in one file would get the same Uid, or the Uid is already a key prefix in the `.resw`. The writer never adds a number. Give one element an `x:Name` or an `x:Uid` by hand, or set a `uidPrefix`, and run again. |
| `inline-content` | Text inside `Run`, `Hyperlink` or mixed inline content. A sentence split across inlines needs one whole key built in code. |
| `not-sole-content` | The text is not the only content of its element. |
| `property-element` | Property-element syntax, such as `<Button.Content>…</Button.Content>`. |
| `setter-value` | A display value on a `Setter` element. |
| `no-text-property` | Text in an element with no known text property. |
| `bound-uid` | The element's `x:Uid` is a markup extension, not a literal. |
| `uid-invalid` | The element's own `x:Uid` holds a dot. |
| `uid-unnameable` | The element has no name and its text has no letters or digits to build a Uid from. |

A staged site stays whole in the XAML. Get the user's go before the real run.

### 3. Real run

The same command without `--dry-run`. Keep `--manifest` if the user wants the record. To convert some files only, add `--only <path>` for each one (paths relative to the app root, forward slashes); a path that is not in the inventory stops the run with exit code 2 before any write.

The writer backs up each file it changes into one batch, gives the element its `x:Uid` (or keeps the one it has), removes the display attribute, and appends the keys to the `.resw`. An attached property's key carries its namespace, for example `<Uid>.[using:Microsoft.UI.Xaml.Automation]AutomationProperties.Name`. Note the `batchId`.

### 4. Build and look

Run `dotnet build` on the app project and show the result. Then tell the user to start the app and look at the converted screens: a key that does not match an element shows as empty text, and no build catches that.

### 5. Say what is not done

- **Staged sites** are still literal text. Give the count by reason.
- **Text composed in C#** was not read.
- **Other languages:** the writer fills the neutral `.resw` only. Each language needs its own `Strings/<language>/Resources.resw` with the same keys.
- **No parity test and no guard.** `winui-resw` emits neither.

### Rollback and re-runs

The same as WPF: `extract <appRoot> --rollback <batchId>` restores every file. A second run changes no file and adds no key.

### WinUI banner

```
═══ Vibe-Lingual localize (WinUI 3) ═══
App:        <appRoot>   Writer: winui-resw

Extract:    <f> XAML file(s) changed · <k> key(s) · <s> site(s) staged (<reason n, reason n>)
Catalog:    <path to Strings/en-US/Resources.resw>
Manifest:   <path, or not written>
Build:      dotnet build <passed | FAILED: n errors>

Backup batch: <batchId>   (rollback: /vibe-lingual:localize --rollback <batchId>)
Not done:     <s> staged site(s) · text composed in C# · other languages' .resw files

Next: start the app and check the converted screens, then clear the staged sites.
```

## Friction triggers

See the family `friction-triggers` convention. Highlights:
- `xaml-build-failed-after-extract` — `dotnet build` failed after a WPF or WinUI extract. P0. Confidence: high.
- `wpf-live-switch-wanted` — the user needs a live language switch, which the WPF writer cannot give. Confidence: high.
- `adapter-not-implemented` — the detected framework has no implemented adapter; localize refused to mutate. Confidence: high.
- `required-decision-unanswered` — the timeZone decision was not answered and date sites exist; the date surface was held. Confidence: high.
- `auto-write-rolled-back` — the user rolled back an auto-applied batch. Confidence: high → raise the auto-write bar or move a category to always-stage.
- `staged-rewrite-rejected` — the user rejected a staged rewrite instead of promoting it. Confidence: medium → tune confidence routing.
- `app-test-suite-red-after-extract` — the app's own tests went red after extraction (likely a missing provider wrapper). P0. Confidence: high.
- `catalog-merge-conflict` — a catalog could not be merged cleanly. Confidence: high.

## Never

- Mutate source without writing the backup FIRST. Order is backup → write → merge catalog → ledger, always.
- Auto-write a file below the high-confidence bar without the user's go (medium stages, low is inline-only). `--stage-all` forces every file to stage — the conservative default for a first pass.
- Edit a co-located test as collateral of a write WITHOUT putting it through the same backup batch first. A test edit outside the batch breaks the "rollback restores exactly" guarantee (the component reverts, the test stays wrapped). The engine backs the test up before wrapping; never hand-edit a test the engine left unwrapped without backing it up into the run's batch yourself.
- Auto-write a blocked file (firebase-admin SSR / unhandled dynamic-route glob). Audit readiness is the gate.
- Auto-resolve the REQUIRED timeZone decision. Surface it; let the user pick.
- Clobber a catalog. Merge — existing keys win; a human-edited translation is never stomped.
- Ship a vibe-lingual API key or call our own external service to translate. Use the APP's configured LLM, or mark the keys for a later pass.
- Extract a structural `Intl` site (tz-offset math / locale-invariant parsing). The scanner excluded it; the codemod leaves it alone. Extracting it corrupts logic (KTD-5).
- Mutate when no implemented adapter claims the app. Report `not-yet-implemented` and stop (KTD-3).
- Run a WPF extract before the user has answered the live-language-switch question.
- Call a WPF or WinUI run done before `dotnet build` passes.
- Edit `Strings.cs` by hand, or replace a `Strings` class that vibe-lingual did not write.
- Apply the JS loop's audit gate, confidence routing or staging folder to a XAML app. They do not exist there.
