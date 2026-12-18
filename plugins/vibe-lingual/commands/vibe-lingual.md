---
description: State-aware router for Vibe-Lingual. Recommends your next move (scan, audit, localize) from cached state, for a Next.js, WPF or WinUI 3 app. Never auto-fires a mutating step.
---

**Engine path for this install:** the plugin root is `${CLAUDE_PLUGIN_ROOT}`, so every engine command is `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" <subcommand> ...`. Claude Code has already filled in the real folder in this line. A skill file read from disk shows it as an unfilled `${...}` placeholder: put this value in its place in every engine command, and never run `node engine/cli.mjs` from the user's app.

Invoke the `vibe-lingual:router` skill.
