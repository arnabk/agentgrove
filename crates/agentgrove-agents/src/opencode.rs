//! Opencode CLI subprocess provider.
//!
//! Spawns `opencode run --format json -m <model> <prompt>`. The CLI
//! emits one JSON object per line on stdout; we translate the shapes
//! we care about ([`AgentEvent::Token`], [`AgentEvent::ToolCall`],
//! [`AgentEvent::ToolResult`], [`AgentEvent::SessionStart`],
//! [`AgentEvent::Done`]) and drop the rest.
//!
//! ## Authentication
//!
//! Like Claude, we delegate entirely to the user's local CLI auth
//! (the `opencode providers` configuration). No keys flow through
//! AgentGrove.
//!
//! ## Models
//!
//! `opencode models` lists every provider/model the user has
//! configured. We live-fetch via `opencode models` (cached via
//! [`crate::models_cache`]) and fall back to a small curated set of
//! built-in opencode models when the CLI isn't on PATH or the
//! command fails. Users with custom configs can still type any
//! `provider/model` string in the per-chat settings dialog.

use crate::{
    AgentEvent, AgentProvider, ProviderDescriptor, ProviderError, ProviderId, SlashCommand,
    SpawnOptions,
};
use async_trait::async_trait;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tracing::{debug, warn};

const BINARY_NAME: &str = "opencode";
const INSTALL_HINT: &str = "https://opencode.ai/docs/install";

/// Default model when the user hasn't picked one. `opencode/big-pickle`
/// is the built-in flagship that ships with the CLI.
const DEFAULT_MODEL: &str = "opencode/big-pickle";

/// Fallback model list used when `opencode models` fails or the
/// binary isn't on PATH. Kept minimal so the dropdown still shows
/// something usable rather than an empty list.
const FALLBACK_MODELS: &[&str] = &[
    "opencode/big-pickle",
    "opencode/deepseek-v4-flash-free",
    "opencode/nemotron-3-super-free",
];

/// Run `opencode models` and split stdout into one model id per
/// line. Returns `Err` with a human-readable reason on failure so
/// the cache layer can keep serving a previous good entry.
async fn fetch_models_live(binary: &std::path::Path) -> Result<Vec<String>, String> {
    let out = Command::new(binary)
        .arg("models")
        .output()
        .await
        .map_err(|e| format!("spawn opencode models: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "opencode models exited with {}: {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let models: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    if models.is_empty() {
        return Err("opencode models returned no entries".into());
    }
    Ok(models)
}

/// Concrete [`AgentProvider`] backed by the `opencode` CLI.
#[derive(Debug, Default, Clone)]
pub struct OpencodeProvider;

impl OpencodeProvider {
    /// Construct a provider. Cheap; detection happens in
    /// [`AgentProvider::detect`].
    #[must_use]
    pub fn new() -> Self {
        Self
    }
}

fn find_binary() -> Option<PathBuf> {
    which::which(BINARY_NAME).ok()
}

async fn read_version(path: &std::path::Path) -> Option<String> {
    let out = Command::new(path).arg("--version").output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

#[async_trait]
impl AgentProvider for OpencodeProvider {
    fn id(&self) -> ProviderId {
        ProviderId::Opencode
    }

    async fn detect(&self) -> ProviderDescriptor {
        let path = find_binary();
        let version = match &path {
            Some(p) => read_version(p).await,
            None => None,
        };
        // Live-fetch the model list via the cache. When the binary
        // isn't on PATH we skip the fetch entirely (no closure) and
        // serve the curated fallback so the dropdown still has
        // something to show in the dialog before the user installs.
        let models: Vec<String> = if let Some(p) = path.as_ref() {
            let p_owned = p.clone();
            let live = crate::models_cache::get_or_fetch(
                ProviderId::Opencode,
                crate::models_cache::DEFAULT_TTL,
                move || async move { fetch_models_live(&p_owned).await },
            )
            .await;
            if live.is_empty() {
                FALLBACK_MODELS.iter().map(|s| (*s).to_string()).collect()
            } else {
                live
            }
        } else {
            FALLBACK_MODELS.iter().map(|s| (*s).to_string()).collect()
        };
        ProviderDescriptor {
            id: ProviderId::Opencode,
            label: "opencode".to_string(),
            available: path.is_some(),
            path,
            version,
            default_model: DEFAULT_MODEL.to_string(),
            models,
            // Session resume is supported via `--session <id>`. We
            // always pair it with `--dir <cwd>` on the spawn so
            // opencode's cwd-rebinding (it normally resumes against
            // the session's original project record) doesn't drift
            // worktree chats into the wrong tree. See `spawn()` for
            // the rationale + flag wiring.
            supports_resume: true,
            supports_current_os: crate::supports_current_os(crate::provider_os_support("opencode")),
        }
    }

    async fn spawn(
        &self,
        prompt: &str,
        opts: SpawnOptions,
        events: mpsc::UnboundedSender<AgentEvent>,
    ) -> Result<(), ProviderError> {
        let path = find_binary().ok_or_else(|| ProviderError::NotInstalled {
            provider: "opencode".into(),
            hint: INSTALL_HINT.into(),
        })?;

        let model = opts.model.as_deref().unwrap_or(DEFAULT_MODEL);
        let mut cmd = Command::new(&path);
        cmd.arg("run")
            .arg("--format")
            .arg("json")
            .arg("-m")
            .arg(model);
        // `--thinking` is opt-in via `effort`. Several opencode-
        // routable models (notably the 9router endpoints) hang for
        // 60+ seconds when the flag is set even though they don't
        // surface a reasoning trace — they end up waiting for an
        // upstream stream that never arrives. Gating on `effort`
        // matches the Claude integration (which uses `effort` to
        // unlock extended-thinking output) and keeps the default
        // path fast.
        if opts.effort.is_some() {
            cmd.arg("--thinking");
        }
        // opencode's working directory is set via `cmd.current_dir()`
        // below. opencode v2 dropped the old `--dir <path>` flag (an
        // unknown flag makes the CLI dump its help to stdout and exit,
        // which looks like a chat that silently never starts), and the
        // `run [<directory>]` positional is ignored in favour of the
        // spawn cwd — so current_dir is the only lever. It also trusts an
        // inherited `$PWD` over the real cwd, so `PWD` is overridden too
        // (else worktree chats run in the backend's dir). opencode binds
        // sessions to a canonicalised project-path hash; keeping the
        // spawn cwd pinned to the worktree keeps resumes scoped.
        // ponytail: resume cwd-rebind relies solely on current_dir;
        // revisit if a future opencode re-adds an explicit dir flag.
        if let Some(session) = opts.resume_session_id.as_deref() {
            cmd.arg("--session").arg(session);
        }
        if opts.auto_approve_tools {
            // opencode's permission prompts assume a TTY; we never give
            // it one. Without this the run sits forever on the first
            // tool call. (v2 renamed `--dangerously-skip-permissions`
            // to `--auto`.)
            cmd.arg("--auto");
        }
        // End flag parsing with `--` so a markdown bullet-list /
        // dash-prefixed prompt isn't mistaken for a short option.
        cmd.arg("--").arg(prompt);
        cmd.current_dir(&opts.cwd)
            .env("PWD", &opts.cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        debug!(
            cwd = %opts.cwd.display(),
            model = model,
            resume = ?opts.resume_session_id,
            "spawning opencode"
        );

        let mut child = cmd.spawn().map_err(|source| ProviderError::Spawn {
            provider: "opencode".into(),
            source,
        })?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| ProviderError::Io(std::io::Error::other("no stdout on child")))?;
        let events_for_stdout = events.clone();
        // Set when the stdout stream itself carried an `error` event.
        // The exit handler below uses this to avoid emitting a second,
        // less-specific error from its stderr fallback.
        let stream_errored = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stream_errored_stdout = stream_errored.clone();
        let stdout_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            // Track which session+message ids we've already emitted
            // SessionStart / text-as-token for, so retries don't
            // double-send.
            let mut session_announced: Option<String> = None;
            let mut last_text_per_part: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                match serde_json::from_str::<serde_json::Value>(&line) {
                    Ok(v) => {
                        for ev in translate(&v, &mut session_announced, &mut last_text_per_part) {
                            if matches!(ev, AgentEvent::Error { .. }) {
                                stream_errored_stdout
                                    .store(true, std::sync::atomic::Ordering::Relaxed);
                            }
                            let _ = events_for_stdout.send(ev);
                        }
                    }
                    Err(e) => {
                        warn!(error = %e, line = %line, "opencode: unparseable line");
                    }
                }
            }
        });

        let stderr = child.stderr.take();
        let stderr_lines = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let stderr_capture = stderr_lines.clone();
        let stderr_task = stderr.map(|stderr| {
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if line.trim().is_empty() {
                        continue;
                    }
                    if let Ok(mut guard) = stderr_capture.lock() {
                        guard.push(line.trim().to_string());
                    }
                }
            })
        });

        let status = child.wait().await?;
        let _ = stdout_task.await;
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        // opencode `run` doesn't emit a terminal `result`-style event
        // in `--format json` today; the stream simply ends when the
        // turn completes. Synthesise a `Done` so downstream logic
        // (FE spinner, persistence flush) knows the turn is over.
        if status.success() {
            let _ = events.send(AgentEvent::Done {
                result: None,
                cost_usd: None,
            });
        } else if stream_errored.load(std::sync::atomic::Ordering::Relaxed) {
            // The stdout stream already carried a specific `error` event
            // (surfaced by `translate`). Don't emit a second, vaguer
            // error from the stderr fallback — that would double-report
            // the same failure in the chat.
        } else {
            // Collect the first meaningful line from stderr — ignore
            // Node.js / Bun stack traces and focus on the actual error.
            let stderr_msg = stderr_lines.lock().ok().and_then(|guard| {
                guard
                    .iter()
                    .find(|l| {
                        // Skip stack frames, internal paths, and empty lines.
                        l.len() < 200
                            && !l.starts_with("    at ")
                            && !l.starts_with("\tat ")
                            && !l.starts_with("  cause:")
                            && !l.contains("/chunk-")
                            && !l.contains("native:")
                    })
                    .cloned()
            });
            let msg = match stderr_msg {
                Some(ref s) if s.contains("SQLiteError") || s.contains("no such column") => {
                    "The opencode CLI has a stale internal database. Run `opencode upgrade` or `rm -rf ~/.local/share/opencode/data` and try again.".to_string()
                }
                Some(s) => format!("opencode failed: {s}"),
                None => format!("opencode exited with status {status}"),
            };
            let _ = events.send(AgentEvent::Error { message: msg });
        }

        Ok(())
    }

    /// User + project Markdown commands. opencode doesn't ship a
    /// curated built-in slash set the way Claude does — its CLI
    /// surface is `opencode run [message..]` and that's about it.
    /// What users DO have is per-user + per-project command files
    /// in `~/.config/opencode/command/*.md` and
    /// `<cwd>/.opencode/command/*.md` (note singular `command`,
    /// not `commands` — opencode's convention).
    async fn slash_commands(&self, ctx: crate::SlashCommandContext<'_>) -> Vec<SlashCommand> {
        let mut out: Vec<SlashCommand> = Vec::new();
        // User-level: ~/.config/opencode/command/.
        if let Some(base) = directories_next::BaseDirs::new() {
            let user_dir = base.config_dir().join("opencode").join("command");
            out.extend(crate::slash_files::scan_markdown_commands(&user_dir));
        }
        // Project-level: <cwd>/.opencode/command/.
        if let Some(cwd) = ctx.cwd {
            let proj_dir = cwd.join(".opencode").join("command");
            // Dedupe by name: user-level wins. opencode itself
            // resolves with the same precedence today.
            let names: std::collections::HashSet<String> =
                out.iter().map(|c| c.name.clone()).collect();
            for c in crate::slash_files::scan_markdown_commands(&proj_dir) {
                if !names.contains(&c.name) {
                    out.push(c);
                }
            }
        }
        out
    }
}

/// Translate one JSON line from `opencode run --format json` into
/// zero or more [`AgentEvent`]s.
///
/// Observed event shapes:
///
/// - `{ type: "step_start", sessionID, part: { messageID, ... } }`
///   -> `SessionStart` (first occurrence only).
/// - `{ type: "text", sessionID, part: { id, messageID, text, ... } }`
///   -> `Token` for the **delta** since the last `text` event with
///   the same `part.id`. The CLI sends the cumulative text per part,
///   not deltas, so we diff against the last seen value.
/// - `{ type: "reasoning", part: { text } }` -> `Thinking`.
/// - `{ type: "tool_use", part: { callID, tool, state: { input } } }`
///   -> `ToolCall`. (Older CLIs used `type: "tool"` and `part.id`;
///   both spellings are accepted.)
/// - `{ type: "tool_use", part: { callID, tool, state: {
///        status:"completed", output } } }` -> `ToolResult`.
/// - `{ type: "error", error: { data: { message } } }` -> `Error`.
/// - `{ type: "step_finish" }` -> dropped (terminal `Done` is
///   synthesised in `spawn` on child exit).
fn translate(
    v: &serde_json::Value,
    session_announced: &mut Option<String>,
    last_text_per_part: &mut std::collections::HashMap<String, String>,
) -> Vec<AgentEvent> {
    let Some(kind) = v.get("type").and_then(|x| x.as_str()) else {
        return vec![];
    };
    match kind {
        "step_start" => {
            let Some(sid) = v.get("sessionID").and_then(|x| x.as_str()) else {
                return vec![];
            };
            if session_announced.as_deref() == Some(sid) {
                return vec![];
            }
            *session_announced = Some(sid.to_string());
            vec![AgentEvent::SessionStart {
                session_id: sid.to_string(),
            }]
        }
        "text" => {
            let part = match v.get("part") {
                Some(p) => p,
                None => return vec![],
            };
            let Some(part_id) = part.get("id").and_then(|x| x.as_str()) else {
                return vec![];
            };
            let Some(full) = part.get("text").and_then(|x| x.as_str()) else {
                return vec![];
            };
            let prev = last_text_per_part.get(part_id).cloned().unwrap_or_default();
            let is_new_part = !last_text_per_part.contains_key(part_id);
            let has_prior_text = !last_text_per_part.is_empty();
            // Append-only stream in practice; if the new text starts
            // with the previous value emit only the delta, else emit
            // the whole new text (defensive against out-of-order or
            // edited parts).
            let delta = if full.starts_with(&prev) {
                full[prev.len()..].to_string()
            } else {
                full.to_string()
            };
            last_text_per_part.insert(part_id.to_string(), full.to_string());
            if delta.is_empty() {
                vec![]
            } else {
                // OpenCode emits independent cumulative text parts. Without
                // a boundary, Markdown joins the final sentence of part A
                // directly onto the first sentence of part B (`report.Next`).
                let text = if is_new_part
                    && has_prior_text
                    && !delta.starts_with('\n')
                    && !delta.starts_with('\r')
                {
                    format!("\n\n{delta}")
                } else {
                    delta
                };
                vec![AgentEvent::Token { text }]
            }
        }
        "reasoning" => {
            let text = v
                .pointer("/part/text")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            if text.is_empty() {
                vec![]
            } else {
                vec![AgentEvent::Thinking {
                    text: text.to_string(),
                }]
            }
        }
        // Current opencode CLIs (1.18+) tag tool events as `tool_use`;
        // older builds used `tool`. Accept both so a CLI upgrade
        // doesn't silently stop streaming tool activity to the chat.
        "tool" | "tool_use" => translate_tool(v),
        // opencode streams recoverable/fatal errors as a stdout event
        // rather than only on stderr. Previously these fell through the
        // `_` arm and vanished — the terminal showed the failure but the
        // chat sat silent. Surface it as an Error so the UI can render it.
        "error" => {
            let msg = v
                .pointer("/error/data/message")
                .and_then(|x| x.as_str())
                .or_else(|| v.pointer("/error/message").and_then(|x| x.as_str()))
                .or_else(|| v.get("message").and_then(|x| x.as_str()))
                .unwrap_or("opencode reported an error")
                .to_string();
            vec![AgentEvent::Error { message: msg }]
        }
        _ => vec![],
    }
}

fn translate_tool(v: &serde_json::Value) -> Vec<AgentEvent> {
    let part = match v.get("part") {
        Some(p) => p,
        None => return vec![],
    };
    let name = part
        .get("tool")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    // Current CLIs key the tool-use id as `callID`; older builds used
    // `id`. Prefer `callID`, fall back to `id`, so ToolCall/ToolResult
    // still pair up for matching in the UI across CLI versions.
    let id = part
        .get("callID")
        .and_then(|x| x.as_str())
        .or_else(|| part.get("id").and_then(|x| x.as_str()))
        .map(String::from);
    let state = part.get("state");
    let status = state
        .and_then(|s| s.get("status"))
        .and_then(|x| x.as_str())
        .unwrap_or("");
    match status {
        "completed" | "error" => {
            let result = state
                .and_then(|s| s.get("output"))
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            vec![AgentEvent::ToolResult { name, result, id }]
        }
        _ => {
            // running / pending / no-status -> treat as a call.
            let args = state
                .and_then(|s| s.get("input"))
                .cloned()
                .unwrap_or(serde_json::Value::Null);
            vec![AgentEvent::ToolCall { name, args, id }]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fresh() -> (Option<String>, std::collections::HashMap<String, String>) {
        (None, std::collections::HashMap::new())
    }

    #[test]
    fn step_start_emits_session_start_once() {
        let line = json!({
            "type": "step_start",
            "sessionID": "ses_abc",
            "part": { "messageID": "msg_1" }
        });
        let (mut sess, mut parts) = fresh();
        let evs = translate(&line, &mut sess, &mut parts);
        assert_eq!(
            evs,
            vec![AgentEvent::SessionStart {
                session_id: "ses_abc".into()
            }]
        );
        // Second occurrence is a no-op.
        let evs2 = translate(&line, &mut sess, &mut parts);
        assert!(evs2.is_empty());
    }

    #[test]
    fn text_event_emits_delta_against_previous() {
        let (mut sess, mut parts) = fresh();
        let first = json!({
            "type": "text",
            "part": { "id": "prt_1", "text": "Hello" }
        });
        assert_eq!(
            translate(&first, &mut sess, &mut parts),
            vec![AgentEvent::Token {
                text: "Hello".into()
            }]
        );
        let second = json!({
            "type": "text",
            "part": { "id": "prt_1", "text": "Hello world" }
        });
        assert_eq!(
            translate(&second, &mut sess, &mut parts),
            vec![AgentEvent::Token {
                text: " world".into()
            }]
        );
    }

    #[test]
    fn new_text_part_starts_a_new_markdown_paragraph() {
        let (mut sess, mut parts) = fresh();
        let first = json!({
            "type": "text",
            "part": { "id": "prt_1", "text": "First part." }
        });
        let second = json!({
            "type": "text",
            "part": { "id": "prt_2", "text": "Second part." }
        });
        assert_eq!(
            translate(&first, &mut sess, &mut parts),
            vec![AgentEvent::Token {
                text: "First part.".into()
            }]
        );
        assert_eq!(
            translate(&second, &mut sess, &mut parts),
            vec![AgentEvent::Token {
                text: "\n\nSecond part.".into()
            }]
        );
    }

    #[test]
    fn text_event_with_unchanged_value_emits_nothing() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "text",
            "part": { "id": "prt_1", "text": "same" }
        });
        let _ = translate(&line, &mut sess, &mut parts);
        assert!(translate(&line, &mut sess, &mut parts).is_empty());
    }

    #[test]
    fn reasoning_becomes_thinking() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "reasoning",
            "part": { "text": "thinking through it" }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::Thinking {
                text: "thinking through it".into()
            }]
        );
    }

    #[test]
    fn tool_running_becomes_tool_call() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "tool",
            "part": {
                "id": "tl_1",
                "tool": "Read",
                "state": { "status": "running", "input": { "path": "x.rs" } }
            }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::ToolCall {
                name: "Read".into(),
                args: json!({ "path": "x.rs" }),
                id: Some("tl_1".into())
            }]
        );
    }

    #[test]
    fn tool_completed_becomes_tool_result() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "tool",
            "part": {
                "id": "tl_1",
                "tool": "Read",
                "state": { "status": "completed", "output": "fn main() {}" }
            }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::ToolResult {
                name: "Read".into(),
                result: json!("fn main() {}"),
                id: Some("tl_1".into())
            }]
        );
    }

    #[test]
    fn tool_use_envelope_with_callid_becomes_tool_result() {
        // Shape emitted by opencode 1.18+: outer type is `tool_use`,
        // the id lives in `part.callID`, and a completed call carries
        // `state.output`.
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "tool_use",
            "part": {
                "type": "tool",
                "tool": "bash",
                "callID": "toolu_1",
                "state": { "status": "completed", "input": { "command": "ls" }, "output": "a\nb\n" }
            }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::ToolResult {
                name: "bash".into(),
                result: json!("a\nb\n"),
                id: Some("toolu_1".into())
            }]
        );
    }

    #[test]
    fn tool_use_running_becomes_tool_call() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "tool_use",
            "part": {
                "type": "tool",
                "tool": "bash",
                "callID": "toolu_2",
                "state": { "status": "running", "input": { "command": "ls" } }
            }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::ToolCall {
                name: "bash".into(),
                args: json!({ "command": "ls" }),
                id: Some("toolu_2".into())
            }]
        );
    }

    #[test]
    fn error_event_becomes_error() {
        let (mut sess, mut parts) = fresh();
        let line = json!({
            "type": "error",
            "sessionID": "ses_1",
            "error": { "name": "UnknownError", "data": { "message": "Unexpected server error." } }
        });
        assert_eq!(
            translate(&line, &mut sess, &mut parts),
            vec![AgentEvent::Error {
                message: "Unexpected server error.".into()
            }]
        );
    }

    #[test]
    fn unknown_types_are_dropped_silently() {
        let (mut sess, mut parts) = fresh();
        let line = json!({ "type": "step_finish" });
        assert!(translate(&line, &mut sess, &mut parts).is_empty());
    }

    #[tokio::test]
    async fn detect_returns_descriptor() {
        let p = OpencodeProvider::new();
        let d = p.detect().await;
        assert_eq!(d.id, ProviderId::Opencode);
        assert_eq!(d.label, "opencode");
        assert_eq!(d.default_model, DEFAULT_MODEL);
        // Opencode resume is enabled, paired with `--dir <cwd>` to
        // override its session-bound cwd. See `detect`/`spawn`
        // docs for the full rationale.
        assert!(d.supports_resume);
        // `available` / `version` / `path` are environment-dependent.
    }
}
