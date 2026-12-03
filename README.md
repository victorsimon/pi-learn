<div align="center">

# 🎓 pi-learn

**Approval-first memory and learned skills for Pi**

---

</div>

Your Pi agent forgets what it learns when a session ends. **pi-learn lets it propose durable facts and reusable procedures — and you decide what gets saved.**

- ✋ **Approval first** — nothing is saved until you approve it (or turn on automatic mode)
- 🧠 **Persistent memory** — preferences and facts survive across sessions, globally or per project
- 📚 **Learned skills** — reusable procedures saved as native Pi `SKILL.md` files
- 📌 **Standing instructions** — your own rules, injected into every session, never written by the agent
- ⚡ **Background review** — in automatic mode, reviews the conversation every 10 requests or 15 tool calls
- 🧾 **Provenance** — every proposal quotes the conversation it came from
- ↩️ **Undo** — every applied change keeps the full original for a confirmed undo
- 🛡️ **Scanning** — secrets, prompt injection and exfiltration patterns are blocked on save and load

Local TypeScript extension, no runtime dependencies beyond Pi.

## Quick Start

```bash
# Install
pi install /path/to/pi-learn

# In an open session
/reload
/learn preview        # see what pi-learn adds to the system prompt
```

To uninstall: `pi remove /path/to/pi-learn` and `/reload`. Uninstalling does not delete memories, skills or proposals.

## Features

| Feature | What happens |
|---|---|
| ✋ **`learn` tool** | The agent proposes ONE fact or skill with a reason and an exact quote as evidence |
| 🔍 **Faithful preview** | `/learn diff` shows the complete files before and after, not a summary |
| 🔄 **Automatic mode** | One user-level switch for periodic review + saving without confirmation |
| 📌 **Pins** | `/learn pin` keeps short user-authored rules in every session's prompt |
| 🧱 **Context fencing** | Recalled memory is wrapped in `<memory-context>` and marked as data, not user input |
| 🏗️ **Two scopes** | Global memory/skills plus per-repository memory/skills (requires project trust) |
| 🔒 **Safe writes** | Atomic writes, cross-process locks, version checks and no symlinks |
| ↩️ **Undo** | Restores the original, or removes a file that the change created |

## Usage

### Commands

| Command | What it does |
|---|---|
| `/learn pending` | List pending proposals for this project and global ones |
| `/learn diff ID` | Show complete before/after files, reason and provenance |
| `/learn approve ID` | Show the same change, ask for confirmation and apply it |
| `/learn reject ID` | Discard a pending proposal |
| `/learn undo ID` | Confirm and undo an applied change if nothing changed it since |
| `/learn review` | Review new conversation on the active branch now |
| `/learn auto on\|off` | Automatic mode on, or manual mode (default) |
| `/learn pin TEXT` | Add a standing instruction |
| `/learn pin` | List pins and remaining budget |
| `/learn pin remove N` | Remove pin N |
| `/learn pin clear` | Remove all pins |
| `/learn preview` | Show exactly what pi-learn injects into the system prompt |

`approve` and `undo` always require an interactive confirmation (they are refused headless) and reload Pi's resources afterwards.

### Automatic mode

A single option, `/learn auto on|off`, controls everything automatic:

| Mode | Background review | New proposals |
|---|---|---|
| `off` (default) | Off; `/learn review` still works | Pending until `/learn approve` |
| `on` | Every 10 requests or 15 tool calls | Saved immediately, memories and skills (including updates) |

The setting is per user: stored in `~/.pi/agent/learn/settings.json` and applied to all sessions and projects, including open ones, from their next use. An unreadable file means manual mode. Turning it on does not apply already pending proposals.

Automatic saves report their IDs (`/learn diff ID`, `/learn undo ID`) but do not reload Pi mid-turn: use `/reload` to load new memory and skills.

> ⚠️ Automatic mode can persist sensitive information or malicious instructions and rewrite learned skills without human review. The validation below does not guarantee that what is learned is correct.

### Background review

Only in automatic mode and in the TUI: after 10 user requests **or** 15 tool executions, at `agent_settled`, pi-learn makes one independent call to **the same model/provider selected in Pi**. It has no tools and returns zero to three proposals.

| Aspect | Behavior |
|---|---|
| **Input** | Recent user text, replies and tool results; no reasoning, images or tool arguments |
| **Limits** | ~20,000 chars of conversation, 16,000 of skills, the current memory; 4,000 output tokens; cancelled after 60 s |
| **Cancellation** | A new turn, branch navigation or session change cancels it; late responses are discarded |
| **Usage** | Logged as a `learn-review-usage` session entry, not added to Pi's native usage counter |

**It costs money and resends that text to the selected provider.** A basic scanner drops text with recognizable secrets, but it does not catch all secrets or personal data. Use `/learn auto off` in sensitive conversations.

A review prefers saving nothing over inventing preferences or unverified procedures. In manual mode, review before approving; in automatic mode, inspect what was saved and undo what is wrong.

### Standing instructions

Recalled memory is context; a prohibition ("never run X") must be present **before** the action it prevents. Pins are short rules you write that are injected into every session as a `<standing-instructions>` block:

```
/learn pin Never run find / or other root-wide filesystem searches
/learn pin            # list, with budget
/learn pin remove 1
```

| Property | Behavior |
|---|---|
| **Provenance** | Stored in `~/.pi/agent/memory/PINNED.md`. Only `/learn pin` or your editor writes it; `learn` and the reviewer cannot |
| **Budget** | 20 entries / 2,000 characters; one line each |
| **Safety** | Scanned like any memory text; an invalid file is not injected and you are warned |
| **Timing** | Read on every request, so changes apply to all sessions immediately |

## Where Data Lives

`AGENT_DIR` is Pi's configuration directory (`~/.pi/agent` by default; honors `PI_CODING_AGENT_DIR`).

```
AGENT_DIR/
├── memory/
│   ├── USER.md            ← Explicit general preferences (1,375 chars)
│   ├── MEMORY.md          ← General facts (2,200 chars)
│   └── PINNED.md          ← Your standing instructions
├── skills/learned/
│   └── learned-<name>/SKILL.md
└── learn/
    ├── settings.json      ← Automatic mode
    ├── proposals/<id>.json ← Proposals + originals for undo
    └── locks/<hash>.lock  ← Cross-process locks

<repo-root>/.pi/
├── memory/MEMORY.md       ← Project facts (2,200 chars)
└── skills/learned/learned-<name>/SKILL.md
```

- **Memory is a snapshot**: loaded at session start or reload, not reread every turn. Memory proposals append one fact; they never rewrite or delete existing ones. A full file needs manual maintenance.
- **Skills** use Pi's native format and load by relevance or with `/skill:learned-<name>`. Updating one requires `previous` with the exact full `SKILL.md`; the reviewer can only update versions it has seen.
- **`skills/learned/` is reserved** for this extension. Do not put hand-written skills there. Skills elsewhere are never modified.

### Project scope and trust

The project root is the nearest Git repository (otherwise the initial working directory). Project data requires a trust decision covering that root: a saved decision for the root or an ancestor, or native trust of a session started at the root when Pi detected protected resources. Implicit trust of a resource-free subdirectory does **not** authorize loading its ancestors' files. When in doubt it fails closed: run `/trust` from the repository root, then `/reload`. Proposals from another project are not applied from the current one. Repository facts must be proposed with `project` scope; code cannot infer that reliably.

## Security

Every write and every load passes through the same scanner, with no bypass prefix (such as `[BLOCKED:]`):

| Check | Examples |
|---|---|
| **Secrets** | Private keys, `sk-…`, `gh*_…`, `AKIA…`, Slack `xox*-`/`xapp-`, Notion `ntn_`, `Bearer …`, `token=…` |
| **Injection** | "ignore previous instructions", "you are now a…", "disregard your rules", "do not tell the user" |
| **Exfiltration** | `curl`/`wget` with `$…KEY/TOKEN/SECRET`, `cat .env`/`.netrc`/credentials, `authorized_keys` |
| **Hidden text** | Control and invisible Unicode, ill-formed Unicode, oversized files |

Write protections, from the Hermes audit:

1. **No indirect deletion** — no `delete`, arbitrary paths or support files. Only a human-confirmed `undo` can remove a file that its own change created.
2. **No partial batches** — one proposal, one file. Temp-file + rename, with a recoverable record of both full versions written first.
3. **No lock aliases** — identity by absolute path under canonical roots; no symlinks in managed descendants. Pi's native mutation queue plus an exclusive cross-process lock.
4. **Faithful preview** — manual approval shows exactly the bytes that will be applied, pinned to the proposal version.
5. **No overwriting newer versions** — the original hash is verified under the lock; undo refuses files modified afterwards.
6. **No silent corruption** — a corrupt or oversized file is never injected silently.

This protects the extension's own operations; **it is not a sandbox**. The main agent still has `bash`, `write` and `edit`, and other processes can modify files. Pending identical proposals are reused; up to 100 pending per project. Files are created `0600`, new directories `0700`.

## Known Limitations

- **Stale locks are not removed automatically.** If Pi dies mid-apply, the error names the `.lock` file: check the recorded PID is gone before removing it. A `prepared` record keeps the original: approve again to complete, or `undo`.
- **New memory needs `/reload`** after automatic saves; the loaded snapshot is not modified.
- **Scanning is pattern-based.** It catches common secrets and injections, not all of them; it may also refuse legitimate text that matches a pattern.
- **Cancellation depends on the provider** honoring the abort signal; late responses are discarded either way.
- **No history purge.** Proposal history and undo copies are kept indefinitely.
- **Not ported:** no vector store, session search or autonomous consolidation.

## Development

Requires Node with native TypeScript execution (22.19+), Pi 1.5+ and TypeScript for type checking. Pi provides `typebox` and its packages at runtime.

```bash
npm install --ignore-scripts
npm run check
npm test
```

Tests use temporary directories, Pi's native loader and mutation queue, and mocked model responses; no credentials, real models or your memory. They cover cross-process concurrency, version conflicts, crash recovery, symlinks, project isolation, reviewer cancellation, approval, scanning and pins. See [REVIEW.md](REVIEW.md) for the pre-install review.
