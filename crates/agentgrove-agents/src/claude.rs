//! Claude provider: launches the `claude` (Claude Code) CLI as a child
//! process and translates its `stream-json` output to [`AgentEvent`]s.
//!
//! ## Authentication
//!
//! We **do not** pass any credentials to the CLI. Whatever auth the
//! user has set up locally — `ANTHROPIC_API_KEY` environment variable,
//! OAuth keychain entry maintained by the CLI, or a `claude.ai`
//! subscription token managed by the CLI — is used transparently.
//! See ADR-0005 for why.
//!
//! ## Branding
//!
//! Per Anthropic's branding guidelines we surface this provider to
//! users as plain **"Claude"**, never "Claude Code". The CLI is
//! "Claude Code" internally, but the AgentGrove product is not.
//!
//! ## Model list
//!
//! Three sources, tried in order:
//!
//! 1. **A custom API endpoint.** `~/.claude/settings.json` may point
//!    `ANTHROPIC_BASE_URL` at an OpenAI-compatible proxy (9router and
//!    friends). Such a proxy publishes its own catalog at
//!    `<base>/v1/models`, and the CLI forwards any id from it as
//!    `--model`. This is the source of truth in that setup — the
//!    Anthropic catalog below is never written, because the CLI never
//!    talks to Anthropic.
//! 2. **The CLI's own catalog** at
//!    `~/.claude/cache/model-catalog/<uuid>-cc.json`, written by the
//!    CLI when it IS authenticated against Anthropic.
//! 3. **A curated static list** as the last resort.

use crate::{
    AgentEvent, AgentProvider, ProviderDescriptor, ProviderError, ProviderId, SlashCommand,
    SpawnOptions,
};
use async_trait::async_trait;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tracing::{debug, warn};

/// Name of the binary we look up via `which`. Same on every OS the CLI
/// supports.
const BINARY_NAME: &str = "claude";

/// Install hint surfaced when the CLI is missing.
const INSTALL_HINT: &str = "https://docs.claude.com/en/docs/claude-code/quickstart";

/// Default model alias when the user hasn't picked one. `sonnet` always
/// resolves to the current Sonnet release.
const DEFAULT_MODEL: &str = "sonnet";

/// Models Claude's CLI accepts, in dropdown display order.
///
/// Two tiers, deliberately in this order so the picker reads from
/// "easy default" → "specific pin":
///
///   1. Family aliases (`opus`, `sonnet`, `haiku`). Each one resolves
///      to whatever Anthropic currently routes that family to — the
///      dropdown never ages out for the common case.
///   2. Dated releases the CLI accepts today. We list these so users
///      who need reproducibility (benchmarks, regression tests,
///      sticky behaviour across releases) can pin an exact version
///      without leaving the dropdown for the per-chat free-form
///      input.
///
/// Adding new releases here is the only edit required when Anthropic
/// ships a new model — no other code changes hook off this list.
const MODELS: &[&str] = &[
    // Tier 1: family aliases — pick this for "I just want a good
    // current default" without thinking about release tags.
    "sonnet",
    "opus",
    "haiku",
    // Tier 2: specific dated releases, newest first within each
    // family. Keep families grouped so the dropdown reads top-down.
    // Opus 4.x family.
    "claude-opus-4-5-20251101",
    "claude-opus-4-1-20250805",
    "claude-opus-4-20250514",
    // Sonnet 4.x family.
    "claude-sonnet-4-5-20250929",
    "claude-sonnet-4-20250514",
    // Haiku 4.x family.
    "claude-haiku-4-5-20251001",
    // Older 3.x lines users sometimes still pin to.
    "claude-3-7-sonnet-20250219",
    "claude-3-5-haiku-20241022",
];

/// Family aliases offered above whatever the live catalog reports.
/// They never age out (Anthropic resolves them server-side), so they
/// stay useful even when the catalog is unreachable.
const ALIASES: &[&str] = &["sonnet", "opus", "haiku"];

/// Is dotted-numeric version `a` older than `b`? Compares segment by
/// segment, treating a missing or non-numeric segment as 0, so
/// "2.1.327" < "9.9.999" and "10.0.0" > "9.9.999" (a plain string
/// compare would get that last one backwards).
fn version_lt(a: &str, b: &str) -> bool {
    let seg = |s: &str| -> Vec<u64> {
        s.split('.')
            .map(|p| {
                p.chars()
                    .take_while(char::is_ascii_digit)
                    .collect::<String>()
                    .parse()
                    .unwrap_or(0)
            })
            .collect()
    };
    let (av, bv) = (seg(a), seg(b));
    for i in 0..av.len().max(bv.len()) {
        let (x, y) = (
            av.get(i).copied().unwrap_or(0),
            bv.get(i).copied().unwrap_or(0),
        );
        if x != y {
            return x < y;
        }
    }
    false
}

/// Model ids from a `model-catalog` JSON document, in dropdown order.
///
/// Thin wrapper over [`parse_catalog_entries`] for callers that only
/// need the ids.
fn parse_catalog_models(raw: &str, cli_version: Option<&str>) -> Vec<String> {
    parse_catalog_entries(raw, cli_version)
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

/// `(id, display name)` pairs from a `model-catalog` JSON document, in
/// dropdown order.
///
/// The CLI writes this catalog (refreshed roughly hourly) to
/// `~/.claude/cache/model-catalog/<uuid>-cc.json`. Each entry carries
/// an `id`, a display `name` ("Opus 5.5"), a `section` and sometimes a
/// `min_claude_code_version`. We keep the catalog's own ordering
/// within a section and put `main` ahead of `overflow`, which is how
/// the CLI's own picker reads.
///
/// Returns an empty vec on anything unexpected (unparseable JSON,
/// missing path, no usable rows) so the caller can fall back to the
/// curated [`MODELS`] list rather than showing an empty dropdown.
fn parse_catalog_entries(raw: &str, cli_version: Option<&str>) -> Vec<(String, String)> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(rows) = v
        .pointer("/catalog/config/models")
        .and_then(|m| m.as_array())
    else {
        return Vec::new();
    };
    let (mut main, mut overflow) = (Vec::new(), Vec::new());
    for row in rows {
        // A row without an id is unusable; skip rather than guess.
        let Some(id) = row.get("id").and_then(|x| x.as_str()) else {
            continue;
        };
        // Hide releases this CLI is too old to accept — offering one
        // would only fail at spawn time. An unknown local version
        // hides nothing.
        if let (Some(min), Some(cur)) = (
            row.get("min_claude_code_version").and_then(|x| x.as_str()),
            cli_version,
        ) {
            if version_lt(cur, min) {
                continue;
            }
        }
        // Fall back to the id when the catalog omits a name, so the
        // FE always has something to render.
        let name = row
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or(id)
            .to_string();
        // Default to `main` so a future section rename doesn't bury
        // everything at the bottom.
        match row.get("section").and_then(|x| x.as_str()) {
            Some("overflow") => overflow.push((id.to_string(), name)),
            _ => main.push((id.to_string(), name)),
        }
    }
    main.extend(overflow);
    main
}

/// Prepend the family aliases to a catalog list, without duplicating
/// an id the catalog already supplied.
fn merge_alias_tier(catalog: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = ALIASES.iter().map(|s| (*s).to_string()).collect();
    for id in catalog {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// Read the newest catalog file the CLI has written. `CLAUDE_CONFIG_DIR`
/// is honoured for parity with the CLI's own override.
async fn read_catalog_text() -> Option<String> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| directories_next::BaseDirs::new().map(|b| b.home_dir().join(".claude")))?;
    let dir = base.join("cache").join("model-catalog");
    let mut entries = tokio::fs::read_dir(&dir).await.ok()?;
    // The directory is keyed by account/surface; take the most
    // recently modified `.json` so a stale sibling can't win.
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    while let Ok(Some(e)) = entries.next_entry().await {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let mtime = match e.metadata().await.and_then(|m| m.modified()) {
            Ok(t) => t,
            Err(_) => continue,
        };
        if newest.as_ref().is_none_or(|(best, _)| mtime > *best) {
            newest = Some((mtime, p));
        }
    }
    let (_, path) = newest?;
    tokio::fs::read_to_string(&path).await.ok()
}

/// Catalog model ids, or empty when no usable catalog exists.
async fn read_catalog_models(cli_version: Option<&str>) -> Vec<String> {
    match read_catalog_text().await {
        Some(text) => parse_catalog_models(&text, cli_version),
        None => Vec::new(),
    }
}

// ---- custom API endpoint (OpenAI-compatible proxy) ---------------------

/// Whether a stderr line is a Claude Code diagnostic rather than an
/// error.
///
/// The CLI tags its own diagnostics `[claude-code:<code>]`. They are
/// informational — e.g. `unrecognized_model` fires when the model id
/// isn't in the CLI's built-in registry (a gateway alias like
/// `Development`), but the request still goes through and the turn
/// succeeds. Surfacing them as errors paints a red banner on a
/// working chat, so we drop them.
///
/// The user's own config can silence them at the source with
/// `modelOverrides` in `~/.claude/settings.json`.
fn is_diagnostic(line: &str) -> bool {
    line.starts_with("[claude-code:")
}

/// The user's Claude config dir (`CLAUDE_CONFIG_DIR` or `~/.claude`).
fn config_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| crate::endpoint::home_dir().map(|h| h.join(".claude")))
}

/// The API base URL + key the Claude CLI itself would use.
///
/// `~/.claude/settings.json` can carry an `env` block (with
/// `ANTHROPIC_BASE_URL`) and an `apiKeyHelper` (a shell command that
/// prints the key). Both are read the same way the CLI reads them, so
/// the model list matches what the CLI will actually accept.
async fn read_endpoint() -> Option<crate::endpoint::Endpoint> {
    let dir = config_dir()?;
    let text = tokio::fs::read_to_string(dir.join("settings.json"))
        .await
        .ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;

    // `env` may hold the base URL directly.
    let mut base_url = v
        .pointer("/env/ANTHROPIC_BASE_URL")
        .and_then(|x| x.as_str())
        .map(str::to_string);

    // The CLI also honours the environment variable itself.
    if base_url.is_none() {
        base_url = std::env::var("ANTHROPIC_BASE_URL").ok();
    }

    // `apiKeyHelper` is a shell command that prints the key.
    let helper = v
        .get("apiKeyHelper")
        .and_then(|x| x.as_str())
        .map(String::from);
    let api_key = match helper {
        Some(cmd) => crate::endpoint::run_key_helper(&cmd).await,
        None => std::env::var("ANTHROPIC_API_KEY").ok(),
    };

    let base_url = base_url?;
    Some(crate::endpoint::Endpoint::new(base_url, api_key))
}

/// Models the endpoint publishes, or empty when there is no custom
/// endpoint or it didn't answer.
async fn read_endpoint_models() -> Vec<String> {
    match read_endpoint().await {
        Some(ep) => crate::endpoint::model_ids(&ep).await,
        None => Vec::new(),
    }
}

/// Concrete [`AgentProvider`] backed by the `claude` CLI.
#[derive(Debug, Default, Clone)]
pub struct ClaudeProvider;

impl ClaudeProvider {
    /// Construct a provider instance. Cheap; detection happens in
    /// [`AgentProvider::detect`].
    pub fn new() -> Self {
        Self
    }
}

/// Locate the `claude` binary on `PATH`. Returned path is canonical
/// when possible so users can copy/paste it.
/// Append any [`SlashCommand`]s from `additions` to `out` whose
/// `name` isn't already present. Built-ins win on name conflict —
/// a user-authored `clear.md` won't shadow the CLI's own /clear
/// because the merge happens after the built-in set is seeded.
fn merge_unique(out: &mut Vec<SlashCommand>, additions: Vec<SlashCommand>) {
    use std::collections::HashSet;
    let seen: HashSet<String> = out.iter().map(|c| c.name.clone()).collect();
    for c in additions {
        if !seen.contains(&c.name) {
            out.push(c);
        }
    }
}

fn find_binary() -> Option<PathBuf> {
    which::which(BINARY_NAME).ok()
}

/// Run `<path> --version` and return the stripped version string.
/// Returns `None` if the call fails or the output looks unexpected.
async fn read_version(path: &std::path::Path) -> Option<String> {
    let out = Command::new(path).arg("--version").output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    // Examples: "2.1.133 (Claude Code)" -> "2.1.133"
    let first = raw.split_whitespace().next()?;
    Some(first.to_string())
}

#[async_trait]
impl AgentProvider for ClaudeProvider {
    fn id(&self) -> ProviderId {
        ProviderId::Claude
    }

    async fn detect(&self) -> ProviderDescriptor {
        let path = find_binary();
        let version = match &path {
            Some(p) => read_version(p).await,
            None => None,
        };
        // Prefer the CLI's own model catalog so new releases appear
        // without an AgentGrove update (every other provider already
        // live-fetches). The curated MODELS list stays as the fallback
        // for a missing/unreadable catalog — e.g. a fresh install that
        // hasn't fetched one yet.
        //
        // A custom API endpoint wins over the catalog: when
        // `ANTHROPIC_BASE_URL` points at a proxy, the CLI never writes
        // an Anthropic catalog (it never talks to Anthropic), and the
        // proxy's own `/v1/models` is the list the CLI will accept.
        let models = {
            let v = version.clone();
            let fetched = crate::models_cache::get_or_fetch(
                ProviderId::Claude,
                crate::models_cache::DEFAULT_TTL,
                || async move {
                    let endpoint = read_endpoint_models().await;
                    if !endpoint.is_empty() {
                        return Ok(endpoint);
                    }
                    let m = read_catalog_models(v.as_deref()).await;
                    if m.is_empty() {
                        Err("no catalog in ~/.claude/cache/model-catalog".to_string())
                    } else {
                        Ok(m)
                    }
                },
            )
            .await;
            if fetched.is_empty() {
                MODELS.iter().map(|s| (*s).to_string()).collect()
            } else {
                merge_alias_tier(fetched)
            }
        };
        ProviderDescriptor {
            id: ProviderId::Claude,
            label: "Claude".to_string(),
            available: path.is_some(),
            path,
            version,
            default_model: DEFAULT_MODEL.to_string(),
            models,
            supports_resume: true,
            supports_current_os: crate::supports_current_os(crate::provider_os_support("claude")),
        }
    }

    /// Display names for the model ids.
    ///
    /// Two sources:
    ///   - The CLI's catalog ("Opus 5.5" for `claude-opus-5-5`).
    ///   - A custom endpoint, which publishes no display name but does
    ///     group ids by `owned_by` (`combo`, `kimi`, `nvidia`, `cc`),
    ///     so the label is the owner.
    ///
    /// The endpoint wins when both exist, for the same reason it wins
    /// in `detect()`: it's the list the CLI will actually accept.
    /// Empty when neither is available, which leaves the FE rendering
    /// raw ids exactly as before.
    async fn model_labels(&self) -> std::collections::BTreeMap<String, String> {
        if let Some(ep) = read_endpoint().await {
            if let Some(entries) = crate::endpoint::entries(&ep).await {
                return entries
                    .into_iter()
                    .filter(|(_, owner)| !owner.is_empty())
                    .collect();
            }
        }
        let version = match find_binary() {
            Some(p) => read_version(&p).await,
            None => None,
        };
        let Some(text) = read_catalog_text().await else {
            return std::collections::BTreeMap::new();
        };
        parse_catalog_entries(&text, version.as_deref())
            .into_iter()
            .collect()
    }

    async fn spawn(
        &self,
        prompt: &str,
        opts: SpawnOptions,
        events: mpsc::UnboundedSender<AgentEvent>,
    ) -> Result<(), ProviderError> {
        let path = find_binary().ok_or_else(|| ProviderError::NotInstalled {
            provider: "Claude".into(),
            hint: INSTALL_HINT.into(),
        })?;

        let model = opts.model.as_deref().unwrap_or(DEFAULT_MODEL);
        let mut cmd = Command::new(&path);
        // `--print` selects non-interactive mode (equivalent to the
        // `-p` short flag). The prompt itself is fed over stdin (see
        // below) rather than as a positional argument, so there is no
        // leading-dash / `--` separator concern and, crucially, no OS
        // `ARG_MAX` ceiling on the prompt size.
        cmd.arg("--print")
            .arg("--output-format")
            .arg("stream-json")
            .arg("--verbose")
            .arg("--include-partial-messages")
            .arg("--model")
            .arg(model);
        if let Some(session) = opts.resume_session_id.as_deref() {
            cmd.arg("--resume").arg(session);
        }
        if let Some(effort) = opts.effort.as_deref() {
            // Maps to the CLI's `--effort` flag (low|medium|high|xhigh|max).
            // Unlocks extended-thinking output on capable models.
            cmd.arg("--effort").arg(effort);
        }
        if opts.auto_approve_tools {
            // Bypass every permission prompt. The CLI normally
            // expects a TTY for these dialogs; AgentGrove doesn't
            // give it one, so without this the agent would block
            // forever the first time it tried to run a Bash / Write
            // / Edit tool.
            cmd.arg("--dangerously-skip-permissions");
        }
        // The prompt is written to stdin after spawn (see feed below),
        // not passed on the command line. A long carried-context prompt
        // (e.g. recent history replayed after a mid-chat provider/model
        // switch clears the session) can exceed the OS argument-length
        // limit and make `execve` fail with E2BIG ("Argument list too
        // long"); stdin has no such limit.
        cmd.current_dir(&opts.cwd)
            .env("PWD", &opts.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        debug!(
            cwd = %opts.cwd.display(),
            model = model,
            resume = ?opts.resume_session_id,
            "spawning claude"
        );

        let mut child = cmd.spawn().map_err(|source| ProviderError::Spawn {
            provider: "Claude".into(),
            source,
        })?;

        // Feed the prompt over stdin, then close it so the CLI sees
        // EOF and starts the turn. Writing from a background task keeps
        // a prompt larger than the pipe buffer from deadlocking against
        // our own stdout reader below.
        if let Some(mut stdin) = child.stdin.take() {
            let prompt_bytes = prompt.to_owned().into_bytes();
            tokio::spawn(async move {
                if let Err(error) = stdin.write_all(&prompt_bytes).await {
                    warn!(%error, "failed writing prompt to claude stdin");
                }
                // Drop closes the pipe → EOF for the child.
                let _ = stdin.shutdown().await;
            });
        }

        // Drive stdout in a background task: parse one JSON object per
        // line, translate to AgentEvent, push to channel.
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| ProviderError::Io(std::io::Error::other("no stdout on child")))?;
        let events_for_stdout = events.clone();
        let stdout_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                match serde_json::from_str::<serde_json::Value>(&line) {
                    Ok(v) => {
                        for ev in translate(&v) {
                            let _ = events_for_stdout.send(ev);
                        }
                    }
                    Err(e) => {
                        warn!(error = %e, line = %line, "claude: unparseable line");
                    }
                }
            }
        });

        // Drain stderr to a separate task so the child doesn't block on
        // a full pipe. We emit one Error event per stderr line that
        // looks like a real error (we can't easily classify; surface
        // all of it).
        let stderr = child.stderr.take();
        let events_for_stderr = events.clone();
        let stderr_task = stderr.map(|stderr| {
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let line = line.trim();
                    if line.is_empty() || is_diagnostic(line) {
                        continue;
                    }
                    let _ = events_for_stderr.send(AgentEvent::Error {
                        message: line.to_string(),
                    });
                }
            })
        });

        let status = child.wait().await?;
        let _ = stdout_task.await;
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        if !status.success() {
            let _ = events.send(AgentEvent::Error {
                message: format!("claude exited with status {status}"),
            });
        }

        Ok(())
    }

    /// Static set of Claude Code slash commands surfaced to the FE
    /// Slash commands surfaced to the FE picker. Union of three
    /// sources, deduped by name (built-in wins on conflict):
    ///
    ///   1. The curated built-in Claude Code commands. Mirrors the
    ///      universal commands the CLI reports under the
    ///      `slash_commands` field of its `system/init` event;
    ///      MCP-specific commands the user may have installed are
    ///      intentionally omitted because they typically require
    ///      flags the picker can't supply.
    ///   2. User-level commands from `~/.claude/commands/*.md`.
    ///      File name (sans `.md`) is the slug; YAML front-matter
    ///      `description:` is the picker hint.
    ///   3. Project-level commands from
    ///      `<ctx.cwd>/.claude/commands/*.md` when `ctx.cwd` is set.
    ///
    /// All async because (2) + (3) read filesystem; the scan is
    /// cheap (few dozen files at most) but we want to stay off the
    /// runtime thread.
    async fn slash_commands(&self, ctx: crate::SlashCommandContext<'_>) -> Vec<SlashCommand> {
        const BUILTINS: &[(&str, &str)] = &[
            ("clear", "Reset the conversation history."),
            ("compact", "Summarise older turns to free context budget."),
            ("context", "Show current context window usage."),
            ("init", "Initialise a CLAUDE.md for this project."),
            ("review", "Ask Claude to review the staged diff."),
            (
                "security-review",
                "Ask Claude for a security-focused review.",
            ),
            ("usage", "Show today's cost/usage summary."),
            ("extra-usage", "Show detailed model-level usage."),
            ("insights", "Surface project insights Claude has gathered."),
        ];
        let mut out: Vec<SlashCommand> = BUILTINS
            .iter()
            .map(|(name, description)| SlashCommand {
                name: (*name).to_string(),
                description: (*description).to_string(),
            })
            .collect();

        // User-level commands: ~/.claude/commands/.
        if let Some(home) = directories_next::BaseDirs::new() {
            let user_dir = home.home_dir().join(".claude").join("commands");
            merge_unique(
                &mut out,
                crate::slash_files::scan_markdown_commands(&user_dir),
            );
        }

        // Project-level commands: <cwd>/.claude/commands/.
        if let Some(cwd) = ctx.cwd {
            let proj_dir = cwd.join(".claude").join("commands");
            merge_unique(
                &mut out,
                crate::slash_files::scan_markdown_commands(&proj_dir),
            );
        }

        out
    }
}

/// Translate one JSON line from `claude --output-format stream-json`
/// into zero or more [`AgentEvent`]s.
///
/// The CLI emits a discriminated union keyed on `type`. The relevant
/// shapes for us are:
///
/// - `{ type: "system", subtype: "init", session_id, ... }`
///   -> `SessionStart`
/// - `{ type: "stream_event", event: { type: "content_block_delta",
///        delta: { type: "text_delta", text } } }`
///   -> `Token`
/// - `{ type: "assistant", message: { content: [{ type:"tool_use",
///        name, input, id }] } }` -> `ToolCall`
/// - `{ type: "user", message: { content: [{ type:"tool_result",
///        tool_use_id, content }] } }` -> `ToolResult`
/// - `{ type: "result", is_error, result, total_cost_usd }`
///   -> `Done` (success) or `Error` (failure)
///
/// Every other shape we drop on the floor (rate-limit pings,
/// stream message_start, etc).
fn translate(v: &serde_json::Value) -> Vec<AgentEvent> {
    let Some(kind) = v.get("type").and_then(|x| x.as_str()) else {
        return vec![];
    };
    match kind {
        "system" => translate_system(v),
        "stream_event" => translate_stream_event(v),
        "assistant" => translate_assistant(v),
        "user" => translate_user(v),
        "result" => translate_result(v),
        _ => vec![],
    }
}

fn translate_system(v: &serde_json::Value) -> Vec<AgentEvent> {
    if v.get("subtype").and_then(|x| x.as_str()) == Some("init") {
        if let Some(sid) = v.get("session_id").and_then(|x| x.as_str()) {
            return vec![AgentEvent::SessionStart {
                session_id: sid.to_string(),
            }];
        }
    }
    vec![]
}

fn translate_stream_event(v: &serde_json::Value) -> Vec<AgentEvent> {
    let inner = match v.get("event") {
        Some(e) => e,
        None => return vec![],
    };
    if inner.get("type").and_then(|x| x.as_str()) != Some("content_block_delta") {
        return vec![];
    }
    let delta = match inner.get("delta") {
        Some(d) => d,
        None => return vec![],
    };
    let delta_kind = delta.get("type").and_then(|x| x.as_str()).unwrap_or("");
    match delta_kind {
        "text_delta" => {
            let Some(text) = delta.get("text").and_then(|x| x.as_str()) else {
                return vec![];
            };
            if text.is_empty() {
                vec![]
            } else {
                vec![AgentEvent::Token {
                    text: text.to_string(),
                }]
            }
        }
        // Extended thinking trace. Anthropic emits this when the model
        // is run with a thinking budget (`--effort` ≥ medium on
        // capable models). The chunked text reads like the model's
        // internal reasoning and is rendered in the FE under a
        // collapsible "Thinking" block separate from the answer.
        "thinking_delta" => {
            let Some(text) = delta.get("thinking").and_then(|x| x.as_str()) else {
                return vec![];
            };
            if text.is_empty() {
                vec![]
            } else {
                vec![AgentEvent::Thinking {
                    text: text.to_string(),
                }]
            }
        }
        _ => vec![],
    }
}

fn translate_assistant(v: &serde_json::Value) -> Vec<AgentEvent> {
    let content = v
        .pointer("/message/content")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for block in content {
        match block.get("type").and_then(|x| x.as_str()) {
            Some("tool_use") => {
                let name = block
                    .get("name")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let id = block.get("id").and_then(|x| x.as_str()).map(String::from);
                let args = block
                    .get("input")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                out.push(AgentEvent::ToolCall { name, args, id });
            }
            // Final-form thinking block (sent on message completion
            // when the model produced reasoning). Streaming
            // thinking_delta events are handled in
            // translate_stream_event. We emit the concatenated
            // result so a client that missed the deltas still has
            // the full text.
            Some("thinking") => {
                if let Some(text) = block.get("thinking").and_then(|x| x.as_str()) {
                    if !text.is_empty() {
                        out.push(AgentEvent::Thinking {
                            text: text.to_string(),
                        });
                    }
                }
            }
            _ => {}
        }
    }
    out
}

fn translate_user(v: &serde_json::Value) -> Vec<AgentEvent> {
    let content = v
        .pointer("/message/content")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for block in content {
        if block.get("type").and_then(|x| x.as_str()) != Some("tool_result") {
            continue;
        }
        let id = block
            .get("tool_use_id")
            .and_then(|x| x.as_str())
            .map(String::from);
        let result = block
            .get("content")
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        // The provider doesn't repeat the tool name on results; leave
        // empty so the FE can match by id.
        out.push(AgentEvent::ToolResult {
            name: String::new(),
            result,
            id,
        });
    }
    out
}

fn translate_result(v: &serde_json::Value) -> Vec<AgentEvent> {
    if v.get("is_error").and_then(|x| x.as_bool()) == Some(true) {
        let msg = v
            .get("error")
            .and_then(|x| x.as_str())
            .or_else(|| v.get("result").and_then(|x| x.as_str()))
            .unwrap_or("claude reported an error")
            .to_string();
        return vec![AgentEvent::Error { message: msg }];
    }
    let result = v.get("result").and_then(|x| x.as_str()).map(String::from);
    let cost_usd = v.get("total_cost_usd").and_then(|x| x.as_f64());
    vec![AgentEvent::Done { result, cost_usd }]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn system_init_becomes_session_start() {
        let line = json!({
            "type": "system",
            "subtype": "init",
            "session_id": "abc-123",
            "cwd": "/tmp",
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::SessionStart {
                session_id: "abc-123".into()
            }]
        );
    }

    #[test]
    fn text_delta_becomes_token() {
        let line = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "delta": { "type": "text_delta", "text": "Hello" }
            }
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::Token {
                text: "Hello".into()
            }]
        );
    }

    #[test]
    fn empty_text_delta_is_dropped() {
        let line = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "delta": { "type": "text_delta", "text": "" }
            }
        });
        assert!(translate(&line).is_empty());
    }

    #[test]
    fn thinking_delta_becomes_thinking_event() {
        let line = json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "delta": { "type": "thinking_delta", "thinking": "Let me work this out…" }
            }
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::Thinking {
                text: "Let me work this out…".into()
            }]
        );
    }

    #[test]
    fn assistant_thinking_block_becomes_thinking_event() {
        let line = json!({
            "type": "assistant",
            "message": {
                "content": [
                    { "type": "thinking", "thinking": "consider three options" }
                ]
            }
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::Thinking {
                text: "consider three options".into()
            }]
        );
    }

    #[test]
    fn assistant_tool_use_becomes_tool_call() {
        let line = json!({
            "type": "assistant",
            "message": {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "Read",
                        "input": { "path": "src/main.rs" }
                    }
                ]
            }
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::ToolCall {
                name: "Read".into(),
                args: json!({ "path": "src/main.rs" }),
                id: Some("toolu_1".into())
            }]
        );
    }

    #[test]
    fn user_tool_result_becomes_tool_result() {
        let line = json!({
            "type": "user",
            "message": {
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": "toolu_1",
                        "content": "fn main() {}"
                    }
                ]
            }
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::ToolResult {
                name: String::new(),
                result: json!("fn main() {}"),
                id: Some("toolu_1".into())
            }]
        );
    }

    #[test]
    fn result_success_becomes_done_with_cost() {
        let line = json!({
            "type": "result",
            "is_error": false,
            "result": "Hi there friend",
            "total_cost_usd": 0.079
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::Done {
                result: Some("Hi there friend".into()),
                cost_usd: Some(0.079)
            }]
        );
    }

    #[test]
    fn result_error_becomes_error_event() {
        let line = json!({
            "type": "result",
            "is_error": true,
            "result": "rate limited"
        });
        let evs = translate(&line);
        assert_eq!(
            evs,
            vec![AgentEvent::Error {
                message: "rate limited".into()
            }]
        );
    }

    #[test]
    fn unknown_types_are_dropped_silently() {
        let line = json!({
            "type": "rate_limit_event",
            "rate_limit_info": { "status": "allowed" }
        });
        assert!(translate(&line).is_empty());
    }

    #[tokio::test]
    async fn detect_returns_descriptor_even_when_cli_missing() {
        // We can't predictably make the binary absent in CI without
        // mucking with PATH, but we can at least verify the call
        // returns a well-formed descriptor and doesn't panic.
        let p = ClaudeProvider::new();
        let d = p.detect().await;
        assert_eq!(d.id, ProviderId::Claude);
        assert_eq!(d.label, "Claude");
        assert!(d.supports_resume);
        assert_eq!(d.default_model, "sonnet");
        // available + version + path are environment-dependent.
    }

    /// A trimmed copy of the real catalog shape written by the CLI to
    /// `~/.claude/cache/model-catalog/<uuid>-cc.json`.
    fn catalog_fixture() -> String {
        json!({
            "version": 2,
            "fetchedAt": 1796255644610i64,
            "staleAt": 1796259006509i64,
            "catalog": {
                "surface": "cc",
                "config": {
                    "id": "cc",
                    "models": [
                        {"id": "claude-opus-5-5", "name": "Opus 5.5", "section": "main",
                         "quick_select": true, "min_claude_code_version": "2.1.280"},
                        {"id": "claude-sonnet-5-5", "name": "Sonnet 5.5", "section": "main",
                         "quick_select": true},
                        // Needs a newer CLI than our fixture reports.
                        {"id": "claude-fable-9-9", "name": "Fable 9.9", "section": "main",
                         "quick_select": true, "min_claude_code_version": "9.9.999"},
                        // Overflow entries must come after main ones.
                        {"id": "claude-opus-4-8", "name": "Opus 4.8", "section": "overflow"},
                        // No id → skipped rather than panicking.
                        {"name": "Nameless", "section": "main"}
                    ]
                },
                "state": {"id": "cc", "model": "claude-sonnet-5-5"}
            }
        })
        .to_string()
    }

    #[test]
    fn catalog_models_are_ordered_main_then_overflow() {
        let got = parse_catalog_models(&catalog_fixture(), Some("2.1.327"));
        assert_eq!(
            got,
            vec![
                "claude-opus-5-5".to_string(),
                "claude-sonnet-5-5".to_string(),
                "claude-opus-4-8".to_string(),
            ],
            "main section first (catalog order), then overflow; no-id rows dropped"
        );
    }

    #[test]
    fn catalog_models_hide_releases_the_installed_cli_is_too_old_for() {
        // Fable 9.9 requires 9.9.999; an older CLI must not be offered
        // a model it would reject at spawn time.
        let got = parse_catalog_models(&catalog_fixture(), Some("2.1.327"));
        assert!(!got.contains(&"claude-fable-9-9".to_string()));
        // 10.x clears the gate, so it shows up.
        let newer = parse_catalog_models(&catalog_fixture(), Some("10.0.0"));
        assert!(newer.contains(&"claude-fable-9-9".to_string()));
    }

    #[test]
    fn catalog_models_keep_everything_when_cli_version_is_unknown() {
        // Unknown version must not silently hide gated models.
        let got = parse_catalog_models(&catalog_fixture(), None);
        assert!(got.contains(&"claude-fable-9-9".to_string()));
    }

    #[test]
    fn catalog_models_empty_on_garbage_so_caller_falls_back() {
        assert!(parse_catalog_models("not json", Some("2.1.327")).is_empty());
        assert!(parse_catalog_models("{}", Some("2.1.327")).is_empty());
    }

    #[test]
    fn claude_code_diagnostics_are_not_errors() {
        // The CLI tags its diagnostics; they must not become error
        // events (a gateway alias like `Development` is not in the
        // CLI's registry, yet the turn succeeds).
        assert!(is_diagnostic(
            r#"[claude-code:unrecognized_model] {"model":"Development","query_source":"sdk"}"#
        ));
        assert!(is_diagnostic("[claude-code:some_future_code]"));
        // Real errors must still surface.
        assert!(!is_diagnostic("Error: request failed"));
        assert!(!is_diagnostic("API Error: 401 Unauthorized"));
        assert!(!is_diagnostic(""));
    }

    #[test]
    fn catalog_entries_carry_display_names() {
        let got = parse_catalog_entries(&catalog_fixture(), Some("2.1.327"));
        assert_eq!(
            got,
            vec![
                ("claude-opus-5-5".to_string(), "Opus 5.5".to_string()),
                ("claude-sonnet-5-5".to_string(), "Sonnet 5.5".to_string()),
                ("claude-opus-4-8".to_string(), "Opus 4.8".to_string()),
            ]
        );
    }

    #[test]
    fn catalog_entry_without_a_name_falls_back_to_its_id() {
        let raw = json!({
            "catalog": {"config": {"models": [{"id": "claude-x-1", "section": "main"}]}}
        })
        .to_string();
        assert_eq!(
            parse_catalog_entries(&raw, None),
            vec![("claude-x-1".to_string(), "claude-x-1".to_string())]
        );
    }

    #[test]
    fn catalog_list_is_prefixed_with_family_aliases() {
        // The aliases stay on top (they never age out), and a catalog
        // id is never duplicated by one.
        let merged = merge_alias_tier(vec!["claude-opus-5-5".to_string(), "sonnet".to_string()]);
        assert_eq!(merged[0], "sonnet");
        assert_eq!(merged[1], "opus");
        assert_eq!(merged[2], "haiku");
        assert_eq!(merged.iter().filter(|m| *m == "sonnet").count(), 1);
        assert!(merged.contains(&"claude-opus-5-5".to_string()));
    }
}
