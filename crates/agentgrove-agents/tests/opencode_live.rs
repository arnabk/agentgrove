//! Live check: an opencode chat runs in `SpawnOptions::cwd` even when the
//! backend's inherited `$PWD` points elsewhere (worktree chats used to run
//! in the backend's own folder). Ignored by default; run with:
//!
//! ```sh
//! cargo test -p agentgrove-agents --test opencode_live -- --ignored --nocapture
//! ```

use agentgrove_agents::opencode::OpencodeProvider;
use agentgrove_agents::{AgentEvent, AgentProvider, SpawnOptions};
use tokio::sync::mpsc;

#[tokio::test]
#[ignore = "requires opencode installed + logged in"]
async fn opencode_runs_in_spawn_cwd_not_inherited_pwd() {
    let dir = std::env::temp_dir().join(format!("ag-oc-cwd-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let dir = dir.canonicalize().unwrap();
    // Simulate the backend's stale $PWD (its own launch dir).
    std::env::set_var("PWD", env!("CARGO_MANIFEST_DIR"));
    let (tx, mut rx) = mpsc::unbounded_channel();
    let opts = SpawnOptions {
        cwd: dir.clone(),
        model: std::env::var("OPENCODE_MODEL").ok(),
        auto_approve_tools: true,
        ..Default::default()
    };
    OpencodeProvider::new()
        .spawn(
            "Run the shell command pwd and reply with only its output.",
            opts,
            tx,
        )
        .await
        .unwrap();
    let mut text = String::new();
    while let Ok(ev) = rx.try_recv() {
        if let AgentEvent::Token { text: t } = ev {
            text.push_str(&t);
        }
    }
    std::fs::remove_dir_all(&dir).ok();
    eprintln!("reply: {text}");
    assert!(
        text.contains(dir.to_str().unwrap()),
        "opencode ran outside spawn cwd {}: {text}",
        dir.display()
    );
}
