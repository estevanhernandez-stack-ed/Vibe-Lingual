---
description: Run the mutating localization loop. Next.js — extract -> wire -> translate -> guard, with confidence routing. WPF — x:Static references, Strings.resx and the public Strings class. WinUI 3 — x:Uid keys and Resources.resw. Every run is backed up, reversible and safe to run again. Mutates the target.
---

**Load the full instructions first:** read `${CLAUDE_PLUGIN_ROOT}/skills/localize/SKILL.md` in full and follow it. This file is only the entry point; the skill is the complete instruction set, and this command shadows it, so it will not load on its own.

**Engine path for this install:** the plugin root is `${CLAUDE_PLUGIN_ROOT}`, so every engine command is `node "${CLAUDE_PLUGIN_ROOT}/engine/cli.mjs" <subcommand> ...`. Claude Code has already filled in the real folder in this line. A SKILL.md read from disk shows it as an unfilled `${...}` placeholder: put this value in its place in every engine command, and never run `node engine/cli.mjs` from the user's app.

Invoke the `vibe-lingual:localize` skill.
