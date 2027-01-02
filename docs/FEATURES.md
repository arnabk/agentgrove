# AgentGrove Feature Tour

What you can do with AgentGrove today. This is a current-state reference, not a release-history log.

## Project Management

- **Folder-based projects** — add any folder; the name is derived from the path.
- **UI folder picker** — browse the filesystem inside the app instead of using the OS dialog; create a new folder inline while picking.
- **Multiple projects open** — several projects at once, each with its own expand/collapse state.
- **Per-project settings** — pre-worktree scripts inherited by every new worktree.
- **Project-scoped state** — each project/worktree keeps its own tabs, editor state, and chat history.

## Git & Worktrees

- **Worktree management** — create, rename, and delete worktrees from the left rail; a newly created worktree is auto-selected as the active scope.
- **Remote-only worktrees** — gated on projects with a git remote; pre-fetches latest first.
- **Pull latest from remote** — fast-forward the main repo's current branch (`git pull --ff-only`) from the project menu; never a surprise merge commit.
- **Change branch** — switch the main repo to another branch, or create one off HEAD, from the project menu.
- **Merge latest from base** — fetch and merge `origin/<base_ref>` into a worktree branch; conflicts abort cleanly and are surfaced, never left half-merged.
- **Collision-free celestial names** — worktrees get unique star, planet, and galaxy names from a pool of 260+ real names; the dialog pre-fills a unique name and never reuses an existing branch.
- **Pre/post scripts** — run setup commands such as `pnpm install` with live console output.
- **Worktree history** — soft-deleted worktrees can be searched and restored, with chat recovery.
- **Branch switching and rename** — switch branches with a picker or rename a worktree's git branch without leaving the app.
- **Remote drift badges** — ahead/behind/diverged counts on each worktree row; click behind to sync.
- **PR/MR badges** — see open PR/MR status, checks, review decision, and merge when ready; completed merges and chat-turn completions refresh the state without reviving stale chips.
- **PR Center** — searchable open PRs/MRs with color-coded age, author, review, and check status; open on GitHub/GitLab or close with confirmation.
- **Branch Center** — searchable local branches with last commit, upstream, current-branch protection, and age; delete branches with confirmation.
- **Ticket integration** — GitHub and GitLab issues with search, copy/open actions, and "Work on this" to create a worktree, assign the ticket, and move it to In Progress.
- **ClickUp panel and filters** — global ClickUp tasks with search, status/priority/label chips, lazy loading, and worktree creation in any repo; filter by list, assignee, and status with paginated, TTL-cached data. Connect with an API key in Settings → Integrations.
- **Worktree status badges** — `creating` and `pre_script` states are visible inline; failed pre-scripts remove the invalid worktree, branch, and record automatically.
- **Galaxy Map** — a zoomable map of current and deleted worktree names, including repeat-visit counts.
- **VSCode-style git diff** — staged/unstaged groups with an inline CodeMirror merge view, theme-aware highlights, gutter ticks, intra-line token marks, and collapsed-lines pills.
- **Diff toggles** — soft-wrap and collapse-unchanged-lines, remembered per user.
- **Per-file discard** — restore tracked files or delete untracked ones, with confirmation.
- **Reviewed markers** — mark changed files as reviewed; progress clears automatically on new edits.
- **GitLab MR parity** — review/check badges and Merge work for GitLab MRs as well as GitHub PRs.

## Editor

- **CodeMirror 6** — syntax highlighting for JS/TS, JSON, Markdown, Rust, and more.
- **Autosave** — debounced 600ms + blur + file-switch + Cmd/Ctrl+S; no save button.
- **Code folding** — fold/unfold with gutter markers and keyboard shortcuts.
- **Markdown preview** — `.md` files open rendered, with Preview / Edit and the last mode remembered.
- **PDF viewing** — open PDFs in the existing document pane.
- **DOCX viewing** — Word documents open read-only, converted to HTML in the browser.
- **Image viewing** — PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, and SVG open with fit and actual-size controls; SVG responses block scripts and external resources on direct navigation.

## Terminal

- **WebSocket terminal** — bidirectional WS for instant output and keystrokes.
- **Multiple terminals** — as many terminal tabs as you want per project/worktree.
- **Correct cwd** — terminals open in the right project or worktree directory.
- **Close confirmation** — closing a terminal tab asks before killing the shell.
- **Auto-close on exit** — Ctrl+D / `exit` closes the tab within ~200ms.
- **Session persistence** — sessions survive page refresh because the PTY stays alive on the backend.
- **Bounded scrollback** — a 2000-line ring buffer keeps the footprint stable.
- **Resize sync** — xterm dimensions sync to the backend PTY on window resize.

## AI Chat

- **Multi-provider** — Claude, opencode, Kimi (including kimi-code v2), Codex, and Kiro through the CLIs you already authenticate. Agent chat runs on Linux and macOS; the agent CLIs are not supported on Windows yet.
- **Live model discovery** — provider catalogs come from live endpoints and CLIs, with cache, manual refresh, and human-readable display names in model pickers.
- **Switch provider mid-chat** — change provider, model, and effort from chat settings.
- **Default provider/model** — choose the agent and model that new chats start with.
- **Chat brief** — a deterministic, collapsible resume card with the goal, last request, latest assistant update, and a request outline with jump-to-request navigation; no extra AI call.
- **Pinned chats** — keep important chats as persistent top-bar chips per project/worktree; other open tabs stay reachable through All tabs, and many pins scroll without covering the switcher.
- **Streaming responses** — real-time token streaming over WebSocket with coalescing and preserved Markdown paragraph boundaries.
- **Rich-text composer** — Tiptap input with Markdown autoformat, lists, headings, bold text, and code blocks.
- **Image and file paste** — paste screenshots or drag/drop files; paths are appended to the prompt and previews render under cross-origin isolation.
- **Voice dictation** — browser Web Speech API transcription, shown only where supported; AgentGrove needs no keys and never receives the audio, though your browser may use its own cloud speech service.
- **Long message truncation** — long user messages and huge assistant replies collapse with show more/less.
- **Markdown rendering** — assistant output via `marked`, sanitized with `DOMPurify`.
- **Thinking blocks** — extended-thinking events rendered as collapsible disclosures.
- **Tool activity rail** — streamed tool calls and results with icons, names, and command previews.
- **Live working indicator** — elapsed timer and a note when a model has no live token stream; only the actively running prompt shows "working".
- **Chat forking** — fork a conversation from any point to explore a different direction.
- **Message retry** — re-trigger the latest user message or regenerate the last assistant turn.
- **Prompt revert** — ask AI to undo the file changes a specific prompt produced.
- **Delete from point** — truncate the conversation from any prompt onward.
- **`/compact`** — summarize the conversation and start a fresh provider session in place across supported providers.
- **Session resume and recovery** — Claude `--resume`, opencode `--session`, Kimi `--session`, Codex `exec resume`, and Kiro `--resume-id`; stale opencode sessions retry with recent context and show "Retrying with fresh context…".
- **Slash commands** — `/` menu with provider commands and user-defined prompt templates.
- **Auto-approve tools** — global default with per-chat override.
- **Send and Stop together** — busy sends queue normally while Stop remains reachable below the composer; stopping kills the CLI subprocess cleanly.
- **Background finish toast and status dots** — shared blue working and green finished tracking across desktop and mobile; "Go to chat" jumps to the correct project/worktree.
- **Local desktop close** — closing a desktop chat chip removes only the local working-set tab and keeps the chat reopenable.
- **Inline tab rename** — double-click a tab to edit its label.
- **Export chat** — download a full chat transcript as Markdown from the tab hover menu.

## Prompt Queue

- **Per-chat queue** — messages sent while AI is busy enqueue instead of disappearing.
- **Auto-send / manual mode** — drain the next message sequentially when a turn ends, or hold until you dispatch it yourself.
- **Send out of order** — dispatch any pending item immediately, not just the head.
- **Drag to reorder** — reorder pending items on desktop.
- **Inline editing** — edit queue items without losing attachments.
- **Inline dock** — the queue lives above the composer; mobile shows a compact queued-message list with Send now.
- **Recurring messages** — schedule a message to repeat on an interval; busy agents receive it through the same queue.
- **One-time scheduled messages** — pick a date and time for a message to be sent once.
- **Multiline schedule composer** — scheduled messages support readable multiline content and themed controls.

## Database

- **Left-rail Database view** — connections and tables next to Projects.
- **Connection manager** — saved Postgres connections with an inline Test button.
- **First-run seed** — a local connection is created from the server default and auto-connected.
- **Tables browser** — filterable list and paginated data grid with 50 rows per page and column filters.
- **SQL editor** — CodeMirror 6 with SQL highlighting and schema autocomplete; Ctrl/Cmd+Enter runs.
- **Safe dynamic results** — arbitrary SELECT result shapes render; DML reports affected rows.

## Notes / Scratchpad

- **Workspace-global scratchpad** — one rich-text note shared across all projects.
- **Tiptap-based** — headings, bullets, ordered lists, task lists, bold, italic, code, quotes, and links.
- **Drag-to-reorder** — grab a block's left-gutter handle to move it.
- **Collapsible headings** — fold sections to group todos.
- **Done-task toggle** — show or hide completed todos with live task counts.
- **Autosave** — debounced with blur/visibility flush; never overwrites non-empty with empty.
- **Cross-instance sync** — edits propagate to other tabs/windows via WebSocket.

## Team Chat

- **Real-time communication** — chat with other developers on the same AgentGrove instance.
- **WebSocket delivery** — instant message broadcast through existing `/ws` channels.
- **Unread badges** — cross-browser unread indicators.
- **Persistent history** — saved to the local SQLite database.
- **Per-person identity** — signed-in email when auth is enabled, otherwise the server's OS user.

## Mobile

Open the same URL on a phone for a shell built for the smaller screen. The viewport chooses it automatically; override with `?ui=mobile`, `?ui=desktop`, or `?ui=auto`, or use Settings.

- **Lightweight** — desktop CodeMirror and xterm dependencies do not download; the full chat composer loads only when a conversation opens.
- **Navigation** — projects and worktrees in a slide-over drawer with worktree create, rename, and delete, plus bottom tabs for Chats, Team, Notes, and Settings.
- **Full AI chat** — streaming replies, thinking traces, collapsed tool activity, attachments, voice dictation, and the same composer behavior as desktop.
- **Chat brief and navigation** — compact resume context, collapse persistence, request outline, and jump-to-request navigation without horizontal overflow.
- **Visible queued messages** — busy sends appear in a compact queue with 44px+ Send now controls.
- **Restorable chats** — Active and Deleted views; restore a deleted chat with its persisted prompt history.
- **Live with desktop** — shared sync and activity tracking, cross-client chat creation, and deep links that open the same scope.
- **Same login** — mobile uses the same optional sign-in as desktop.
- **All of Settings** — the same settings tabs rendered full-screen rather than in a dialog.
- **Desktop-only surfaces** — editor and image/file viewing, terminal, diff, database, ClickUp, galaxy map, and command palette. See [ADR-0009](./adr/0009-mobile-shell-and-frontend-layering.md).

## Reusable Prompt Templates

- **Settings → Prompts** — create, edit, and delete named templates.
- **Default seeds** — Create PR, Code review, Explain, Write tests, Refactor, Debug, Commit message, Summarize, and Merge from remote.
- **Quick picker** — insert a template from the chat input's sparkle icon.

## File Search (Cmd+P)

- **Fuzzy file finder** — `nucleo-matcher` powered search across large repositories.
- **Gitignore-aware** — uses the `ignore` crate's parallel walker, the same family ripgrep uses.
- **Live index** — per-project file index with manual refresh.
- **Empty-query browse** — opens the first 50 indexed files before you type.
- **Delete files and folders** — use the explorer context menu with confirmation; recursive folder deletes require an explicit prompt.
- **Create new folder** — create a folder inline in the Add-project picker.

## Settings & Themes

- **Tabbed** — Appearance, Prompts, Providers, Agents, Integrations, and Backups; desktop dialog or full-screen mobile using one implementation.
- **Built-in themes** — AgentGrove Dark and Light, Solarized Dark, Tokyo Night, and Material Dark.
- **Custom themes** — create and persist personal color themes, applied live.
- **Fonts and size** — multiple UI/mono font presets and global size control.
- **Provider management** — detection status for each installed agent CLI.
- **Auto-approve toggle** — global default with per-chat override.
- **Database backups** — list snapshots, restore with confirmation, and snapshot automatically before migrations.

## Memory & Performance

- **Memory indicator** — top-right pill showing app-attributable, backend RSS, and JS+DOM breakdown.
- **Popover breakdown** — click the pill for per-category numbers.
- **Client memory-growth monitor** — samples browser and backend metrics every 15s and appends a compact trend to `<state_dir>/logs/mem.log` for leak debugging.
- **Bounded retention** — windowed chat history and a virtualized timeline with a live mounted-row indicator; long messages use gradient fades rather than nested scrollbars.
- **Delta terminal streaming** — WebSocket output instead of HTTP polling loops.
- **Instant chat switch** — a bounded, module-scoped, least-recently-used chat cache restores recent context immediately, even after A→B→A pane switches.
- **Light chat lists** — opt-in summary responses avoid downloading full prompt histories for project lists; older clients can still request the full response.

## Cross-Instance Sync

- **WebSocket broadcast** — project, worktree, chat, and notes mutations propagate to all clients.
- **Echo suppression** — self-echo guards prevent reload loops on your own edits.
- **Layout persistence** — per-scope UI state, pinned chats, drafts, and active selection persist through the layout API.
- **Route error toast** — a red banner when the URL points to a deleted project or worktree.
- **Stale-response protection** — active-chat polling is single-flight and history views ignore responses from older modes or queries.

## Data Safety

- **SQLite persistence** — chats, prompts, events, queue, and layout survive backend restarts.
- **Restorable deletion** — restoring a chat rehydrates its persisted prompts rather than reopening an empty record.
- **Auto-snapshots** — the database is snapshotted before every migration; the last 10 are kept.
- **Forward-only migrations** — pre-commit and CI guards prevent editing applied migrations.
- **Restore CLI** — `just restore-db <name>` recovers a snapshot.
- **Encrypted secrets** — integration tokens such as ClickUp's are encrypted at rest with XChaCha20-Poly1305. Agent CLIs keep their own sign-in.

## Authentication (optional)

- **Off by default** — no login; the server trusts whoever reaches the loopback socket.
- **Loopback-first networking** — development listens on `127.0.0.1` by default; network exposure is an explicit choice.
- **Google sign-in** — set `AGENTGROVE_GOOGLE_CLIENT_ID` and `AGENTGROVE_GOOGLE_CLIENT_SECRET` to require login with server-side OAuth.
- **Access control** — restrict by domain (`AGENTGROVE_AUTH_ALLOWED_DOMAINS`) and/or exact email (`AGENTGROVE_AUTH_ALLOWED_EMAILS`).
- **Stateless sessions** — an AEAD-sealed session cookie signed with the machine-bound keyring; no session table.
- **Remote access via tunnel** — the dev server proxies API and WebSocket traffic, with its file route restricted from leaking the state directory ([guide](./guides/local-dev.md#reaching-the-dev-ui-from-another-host-tunnel--reverse-proxy)).
- See [`docs/SECURITY.md`](./SECURITY.md#google-login-optional) for setup and the Google Cloud Console redirect URI.

## Developer Experience

- **Release notifications** — in-app toast when a new GitHub release is available.
- **Hot reload** — `just dev` runs the backend and frontend together.
- **Cross-platform** — Linux, macOS, and Windows scripts and paths; agent-chat CLI availability still depends on provider support.
- **Draggable panels** — left rail, right sidebar, and queue dock are resizable.
- **Left-rail collapse** — hide the rail into an icon-only mini bar.
- **Open in OS file manager** — reveal a project/worktree in Finder, Explorer, or Files.
- **Custom dialogs** — themed confirm and alert dialogs.
- **URL routing** — scope, pane, chat, and file are encoded in the URL and restored on refresh.
- **Layered frontend** — `core` / `ui` / `features` / `shells` with eslint-enforced boundaries. See [frontend architecture](./architecture/frontend.md).

## Quality & Open Source

- **MIT licensed** with a contributing guide, Code of Conduct, and security policy.
- **Tested** — backend endpoint tests and frontend unit/browser specs covering desktop Chrome and a Pixel 7 mobile shell, plus Ubuntu and Windows nightly runs.
- **3 CI badges** — CI, Release, and Nightly workflows.
- **Auto-release** — every push to `main` bumps the patch version and publishes a source-only GitHub Release; there are no prebuilt binaries.
- **ADRs** — architecture decision records for key choices.

## Next steps

- [Quick Start](../README.md#quick-start)
- [Documentation index](./README.md)
- [Security guide](./SECURITY.md)
- [Architecture overview](./architecture/overview.md)
