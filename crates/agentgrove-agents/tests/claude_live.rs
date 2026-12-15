//! Live check: the Claude CLI's `[claude-code:unrecognized_model]`
//! diagnostic must not reach the UI as an error.
//!
//! The CLI prints that line on stderr whenever the requested model id
//! isn't in its built-in registry — which is every id served by a
//! gateway/proxy (e.g. `Development`). The turn still succeeds, but
//! AgentGrove used to surface the diagnostic as an error, painting a
//! red banner on a working chat.
//!
//! Ignored by default; run with:
//!
//! ```sh
//! cargo test -p agentgrove-agents --test claude_live -- --ignored --nocapture
//! ```

use agentgrove_agents::claude::ClaudeProvider;
use agentgrove_agents::{AgentEvent, AgentProvider, SpawnOptions};
use tokio::sync::mpsc;

#[tokio::test]
#[ignore = "requires claude CLI installed + a reachable endpoint"]
async fn claude_diagnostic_is_not_reported_as_an_error() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    // A gateway alias: not in the CLI's registry, so the diagnostic fires.
    let model = std::env::var("CLAUDE_LIVE_MODEL").unwrap_or_else(|_| "Development".to_string());
    let cwd = std::env::temp_dir().join(format!("ag-claude-live-{}", std::process::id()));
    std::fs::create_dir_all(&cwd).unwrap();
    let cwd = cwd.canonicalize().unwrap();
    let opts = SpawnOptions {
        cwd: cwd.clone(),
        model: Some(model.clone()),
        auto_approve_tools: true,
        ..Default::default()
    };
    ClaudeProvider::new()
        .spawn("reply with exactly: OK", opts, tx)
        .await
        .unwrap();

    let mut errors = Vec::new();
    let mut tokens = String::new();
    while let Ok(ev) = rx.try_recv() {
        match ev {
            AgentEvent::Error { message } => errors.push(message),
            AgentEvent::Token { text } => tokens.push_str(&text),
            _ => {}
        }
    }
    eprintln!("model={model} errors={errors:?} tokens={tokens:?}");
    std::fs::remove_dir_all(&cwd).ok();

    assert!(
        !errors.iter().any(|e| e.contains("unrecognized_model")),
        "CLI diagnostic leaked as an error: {errors:?}"
    );
    assert!(
        !errors.iter().any(|e| e.contains("[claude-code:")),
        "CLI diagnostic leaked as an error: {errors:?}"
    );
}
