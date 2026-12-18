---
description: Audit a Next.js/React app for i18n-retrofit gotchas and per-file readiness, then propose a phased plan. Writes .vibe-lingual/state/audit.json + a dated audit report. Read-only. Stands down on a WPF or WinUI 3 app.
---

**Load the full instructions first:** read `${CLAUDE_PLUGIN_ROOT}/skills/audit/SKILL.md` in full and follow it. This file is only the entry point; the skill is the complete instruction set, and this command shadows it, so it will not load on its own.

**Engine path for this install:** the plugin root is `${CLAUDE_PLUGIN_ROOT}`, so every engine command is `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" <subcommand> ...`. Claude Code has already filled in the real folder in this line. A SKILL.md read from disk shows it as an unfilled `${...}` placeholder: put this value in its place in every engine command, and never run `node engine/cli.mjs` from the user's app.

Invoke the `vibe-lingual:audit` skill.
