<p align="center"><img src="assets/brand/icon.svg" width="120" alt="vibe-lingual mark"></p>

# Vibe-Lingual

Localize your app's UI without corrupting its logic. A Claude Code plugin that finds every user-facing string, then moves the text into your stack's resource files with a backup for every change.

Three stacks have a writer:

| Stack | Writer | A converted string becomes |
|---|---|---|
| Next.js App Router | `next-intl` | a `t('key')` call, with the text in `messages/` |
| WPF | `wpf-resx` | `{x:Static loc:Strings.Key}`, with the text in `Strings.resx` |
| WinUI 3 | `winui-resw` | an `x:Uid` on the element, with the text in `Resources.resw` |

## Install

```text
/plugin marketplace add estevanhernandez-stack-ed/vibe-plugins
/plugin install vibe-lingual@vibe-plugins
```

Then run `/vibe-lingual` in your app. It reads the app and recommends the next step. The first step, `/vibe-lingual:scan`, changes nothing.

The engine needs Node 20 or later.

## Where things are

- [plugins/vibe-lingual/README.md](plugins/vibe-lingual/README.md): the commands, what each writer does, and its limits. Read the limits before a WPF run.
- [CHANGELOG.md](CHANGELOG.md): what changed in each release.
- [docs/dogfood](docs/dogfood): the record of each run on a real app.
- [docs](docs): the design notes for each stack.

## Development

```bash
cd plugins/vibe-lingual
npm ci
npm test
node ../../scripts/check-plugin.js
```

The tests are native ESM. Use `npm test`, not bare `npx jest`.

## License

MIT. Copyright 626Labs LLC. See [LICENSE](LICENSE).

Part of the [Vibe plugin family](https://github.com/estevanhernandez-stack-ed/vibe-plugins) from 626Labs.
