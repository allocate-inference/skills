# Recursive Kernel

Bring Allocate cloud agents into the tool you already use. Give your agent a goal in your own words. It can delegate work, stream progress, answer ordinary questions with your input and verify what comes back. Every new cloud turn checks your organization's RecursiveDB for approved guidance.

[Interactive setup](https://allocate.network/recursive-kernel) · [Connect your agent](#connect) · [Read the skill](skills/recursive/SKILL.md) · [HTTP reference](skills/recursive/references/http.md) · [How RecursiveDB works](https://allocate.network/docs/recursivedb)

## Install

From a trusted project, inspect the files and install the skill with the Agent Skills CLI.

```sh
npx skills add allocate-inference/skills --skill recursive
```

| Host | Setup |
| --- | --- |
| Cursor, Codex, Pi, OMP | Use the project folder `.agents/skills/recursive/`. For OMP, choose the universal target. |
| Claude Code | Choose Claude Code in the installer or copy the folder to `.claude/skills/recursive/`. |
| T3 Code | Install for the provider used by the thread. Start a fresh thread after installation. |
| Chat bots, including a Grok-based bot | Connect a trusted backend with authenticated HTTP and per-user access controls. A chat prompt alone cannot provide a secure connection. |
| Other agents | Copy the entire [skill folder](skills/recursive) into the host's skill directory or use the HTTP reference. |

## Connect

Set `ALLOCATE_API_KEY` in your host's secret store. Use a key scoped to the intended agent where possible. Personal organization keys also work. Keys restricted by workspace, database or spending limits cannot start remote sessions. Keep your existing controls and never paste a key into a conversation.

With Node 20+ installed, run the following from the installed skill directory.

```sh
node scripts/recursive.mjs targets
```

This checks available agents, account limits and the RecursiveDB requirement. It starts no cloud work. Normal account charges apply when you run work.

Every cloud turn checks RecursiveDB automatically with no separate setup. To read lessons directly or suggest a correction, an active member needs personal database access and permission for that action. With an agent key, give the proposed wording to a member to submit.

## Use it

Ask your agent to use Recursive and describe your outcome, constraints and what it may share. You decide the task. A connected repository is optional. Local files and uncommitted changes stay local unless you authorize sharing them.

The bundled client takes text on stdin and emits JSON lines. See `node scripts/recursive.mjs --help`. It never scans the working directory. Review all input yourself. Basic credential checks cannot catch every secret. Use `--quiet` to hide deltas and cursor updates. A session ID lets you reconnect with `watch`.

Every new turn checks approved lessons. If the check fails, the agent stops. Workspace policy controls what gets recorded. A correction you choose to submit goes to review. Once approved, it can guide future turns across hosts. Installing the skill does not retrain your model.

## Verify the client

Run `node --test` in this repository. Tests simulate the public API locally and require no credentials or network access.
