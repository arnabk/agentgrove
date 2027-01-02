<div align="center">

# AgentGrove

**Isolated worktrees for AI coding agents. One calm, local-first command center.**

[![CI](https://github.com/arnabk/agentgrove/actions/workflows/ci.yml/badge.svg)](https://github.com/arnabk/agentgrove/actions/workflows/ci.yml)
[![Release](https://github.com/arnabk/agentgrove/actions/workflows/release.yml/badge.svg)](https://github.com/arnabk/agentgrove/actions/workflows/release.yml)
[![Nightly](https://github.com/arnabk/agentgrove/actions/workflows/nightly.yml/badge.svg)](https://github.com/arnabk/agentgrove/actions/workflows/nightly.yml)
[![Latest release](https://img.shields.io/github/v/release/arnabk/agentgrove?color=7c5cff)](https://github.com/arnabk/agentgrove/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-56d8c0)](./LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-7c5cff)](#platform-support)

![AgentGrove — isolated worktrees, one calm command center](./docs/assets/readme-banner.svg)

</div>

AgentGrove keeps projects, git worktrees, AI chats, terminals, files, database tools, notes, and team chat in one window. The backend is Rust; the UI is SolidJS. Projects, chat history, and settings are stored on your machine; prompts go only to the agent CLIs and providers you choose to use.

**[Explore the full feature tour →](./docs/FEATURES.md)**

## Why AgentGrove

| | |
|---|---|
| **Isolated worktrees**<br>Give every task its own branch, directory, agent chat, terminal, and queue. No more agents editing over each other. | **AI chat with context**<br>Use Claude, opencode, Kimi, Codex, or Kiro through the CLIs you already trust. Chat brief restores the goal, last request, and latest update instantly. |
| **Queues + schedules**<br>Busy sends wait visibly. Reorder, edit, dispatch out of order, or schedule one-time and recurring prompts. | **Editor + files**<br>Open code with autosave, rendered Markdown, PDFs, DOCX, and images with fit/actual-size controls. |
| **Postgres, side by side**<br>Inspect tables, filter rows, and run SQL beside the worktree you are reviewing. | **Desktop + mobile**<br>Switch chats on desktop, then check context, dispatch a queued message, or restore a deleted chat from your phone. |

## See it in action

Screenshots use a demo project with sample data and scripted replies.

### A workspace that keeps the worktrees clear

![AgentGrove desktop workspace with two worktrees, a launch chat, queued prompt, and launch checklist](./docs/assets/workspace-desktop.png)

Each worktree has its own scope, tabs, and activity. The left rail keeps the boundaries visible while the chat and notes stay in view.

### Resume the conversation, not just the scroll position

![Chat brief showing the goal, last request, latest assistant update, and a queued announcement](./docs/assets/chat-brief-queue.png)

Chat brief gives you the goal, last request, and where the agent stopped. Pin important chats, jump to an earlier request, and send queued messages when you are ready.

### View project files without leaving the workspace

![Image viewer displaying the AgentGrove banner with Fit and Actual size controls](./docs/assets/editor-image-view.png)

Code, rendered Markdown, PDFs, DOCX, and images open in the same editor pane. Switch images between fit and actual size; SVG scripts and external resources stay blocked.

### Check the data behind the change

![Postgres database view showing a release_train table with feature versions and status](./docs/assets/database-demo.png)

Connect to Postgres, inspect tables, filter rows, and run SQL next to the code you are reviewing.

### Keep notes and team updates beside the work

![Team Chat beside an agent conversation and queued message](./docs/assets/notes-team-demo.png)

Team Chat carries updates between people on the same instance. The Notes tab beside it holds a shared scratchpad, shown in the first screenshot. Both sync live across open windows.

### Carry the conversation onto your phone

![Mobile AgentGrove chat with Chat brief, assistant replies, a queued message, and Send now](./docs/assets/mobile-chat.png)

Open the same URL on a phone to follow replies, send queued messages, or restore a deleted chat. Links open the same chat on either device.

## Quick Start

Prerequisites: Node.js, pnpm, just, and the Rust toolchain. The project pins Rust through `rust-toolchain.toml`.

```sh
# macOS with Homebrew
brew install node pnpm just
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Clone and run
git clone https://github.com/arnabk/agentgrove.git
cd agentgrove
just setup  # once: Rust components, frontend deps, test browser, git hooks
just dev    # BE + FE hot reload on http://localhost:5173
```

On Linux, install the equivalent packages with your distro's package manager. On Windows, use `winget install Rustlang.Rustup OpenJS.NodeJS pnpm.pnpm Casey.Just` or the rustup and pnpm installers. See the [Windows development guide](./docs/guides/windows-dev.md).

By default, AgentGrove listens only on `127.0.0.1`. To reach it from another device, use `AGENTGROVE_BIND=0.0.0.0 just dev` and enable [Google login](./docs/SECURITY.md#google-login-optional) first.

### Your first worktree

1. Select **+** next to Projects and choose a git repository that has a remote.
2. Open the project's **⋮** menu and choose **New worktree**. A unique name is filled in for you.
3. Open the worktree's **⋮** menu, choose **New chat**, and pick an agent and model.
4. Send a task. Repeat with another worktree to run a second agent alongside it.

### Platform support

| | Linux | macOS | Windows |
|---|:---:|:---:|:---:|
| Workspace: worktrees, editor, terminal, database, notes | ✓ | ✓ | ✓ |
| AI agent chat | ✓ | ✓ | Not yet |

Agent chat needs at least one supported agent CLI installed and signed in. The agent CLIs are not supported on Windows yet.

### Keep it running (auto-start on login)

`just dev` stays in the foreground. Install AgentGrove as a native OS service to start it on login and restart it after a crash—no Docker required:

```sh
just service-install     # macOS launchd · Linux systemd --user · Windows Task Scheduler
just service-uninstall   # stop + remove; ./.data remains untouched
```

The app serves on http://localhost:5173 and the backend API on `:4317`. For a foreground run without hot reload, use `just console` or `just start`.

## Local-first by default

- **Your data stays local** — chats, prompts, events, queue, and layout live in `./.data/agentgrove.sqlite`, with snapshot backups.
- **Loopback first** — there is no network listener beyond localhost unless you opt in.
- **Encrypted integration tokens** — tokens such as ClickUp's use XChaCha20-Poly1305 at rest. Agent CLIs keep their own sign-in.
- **Optional access control** — enable Google sign-in and restrict access by domain and/or exact email before exposing the app.
- **Recovery built in** — restore deleted chats with their persisted prompt history and use `just restore-db <name>` for snapshots.

Read the [security guide](./docs/SECURITY.md) before exposing AgentGrove through a tunnel or LAN.

## Troubleshooting

- **Blank page or no projects after reboot:** the backend is not running; your data is safe. Run `just dev`, `just console`, or install the service, then check `curl -s http://localhost:4317/health`.
- **The app looks empty after starting the binary directly:** `./target/debug/agentgrove` picks a random port when `AGENTGROVE_PORT` is unset. Start through the just recipes, which pin `:4317`. Your database is still at `./.data/agentgrove.sqlite`, with snapshots under `./.data/backups/`.
- **Rust build reports Cargo 1.83 / missing edition 2024:** rustup is shadowed on your `PATH`. Put it first with `export PATH="$HOME/.cargo/bin:$PATH"`; the just run recipes already do this.
- **Service installed on macOS but the app never comes up (repo on an external drive):** launchd cannot open log files on a non-boot volume and fails with `EX_CONFIG` (78). The installer already sends supervisor logs to `~/Library/Logs/agentgrove.service.*.log`; do the same in a hand-written plist. App logs are in `.data/logs/`.
- **Missing source (`could not find Cargo.toml` or `crates/agentgrove-*`):** the checkout is sparse. Run `git sparse-checkout disable`; it does not touch `./.data` or `node_modules`.
- **Other startup issues:** see the [local development guide](./docs/guides/local-dev.md) and [running tests](./docs/guides/running-tests.md).

## Documentation

- **[Full feature tour](./docs/FEATURES.md)** — complete current capability reference.
- [Architecture overview](./docs/architecture/overview.md)
- [Frontend layering and mobile shell](./docs/architecture/frontend.md)
- [Agent provider guide](./docs/guides/agent-providers.md)
- [Chat and queue routing](./docs/architecture/chat-queue-routing.md)
- [Data safety and restore](./docs/operations/data-safety.md)
- [Memory debugging](./docs/operations/memory-debugging.md)
- [Comparison with other tools](./docs/comparison.md)
- [Local development](./docs/guides/local-dev.md)
- [Security policy](./docs/SECURITY.md)
- [Architecture decision records](./docs/adr/)
- [Documentation index](./docs/README.md)

## Contributing

Bug reports and pull requests are welcome. Start with the [contributing guide](./docs/CONTRIBUTING.md), then run the main checks before opening a pull request:

```sh
just check
```

## License

[MIT](./LICENSE) — use it, adapt it, and tell us what breaks.
