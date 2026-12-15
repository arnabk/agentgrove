//! Live model discovery from a provider's own API endpoint.
//!
//! Every provider CLI can list its models — but each one lists them
//! differently, and some only keep the list in a file the CLI writes
//! under conditions our setup may never meet (a custom base URL, an
//! account tier, a first run). The reliable source of truth for
//! "what can I actually run?" is the endpoint the CLI itself talks
//! to: an OpenAI-compatible gateway publishes its catalog at
//! `GET {base}/v1/models`.
//!
//! This module holds the shared plumbing:
//!
//! - [`Endpoint`] — a base URL plus an optional API key.
//! - [`fetch_entries`] — `GET {base}/v1/models`, parsed.
//! - [`run_key_helper`] — run the shell command a CLI's config uses
//!   to produce its key (`apiKeyHelper`, `api_key_command`, …).
//! - [`entries_cache`] — a 5-minute cache so two callers (the model
//!   list and the display labels) share one request.

use serde_json::Value;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::process::Command;
use tracing::warn;

/// A provider endpoint and the credential to read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    /// Base URL without a trailing slash, e.g. `http://host:8337`.
    pub base_url: String,
    /// The bearer/x-api-key token, if we could resolve one.
    pub api_key: Option<String>,
}

impl Endpoint {
    /// Build an endpoint, trimming a trailing slash off the base URL.
    #[must_use]
    pub fn new(base_url: impl Into<String>, api_key: Option<String>) -> Self {
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
            api_key: api_key.filter(|k| !k.trim().is_empty()),
        }
    }
}

/// The user's home directory, or `None` when it can't be resolved.
pub fn home_dir() -> Option<PathBuf> {
    directories_next::BaseDirs::new().map(|b| b.home_dir().to_path_buf())
}

/// Run a CLI's key-producing shell command and capture its output.
///
/// The command is the user's own (from their config file), so this
/// runs with the same privileges the CLI would give it. Output is
/// trimmed: helpers commonly append a newline.
pub async fn run_key_helper(cmd: &str) -> Option<String> {
    let shell = if cfg!(windows) { "cmd" } else { "sh" };
    let flag = if cfg!(windows) { "/C" } else { "-c" };
    let out = Command::new(shell)
        .arg(flag)
        .arg(cmd)
        .stdin(Stdio::null())
        .output()
        .await
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let key = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if key.is_empty() {
        None
    } else {
        Some(key)
    }
}

/// `(id, owner)` pairs from an OpenAI-compatible endpoint.
///
/// The response is `{"data": [{"id": "…", "owned_by": "…"}, …]}`.
/// We keep the endpoint's own order.
pub fn parse_entries(raw: &str) -> Vec<(String, String)> {
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(rows) = v.get("data").and_then(|x| x.as_array()) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|r| {
            let id = r
                .get("id")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())?;
            let owner = r
                .get("owned_by")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("")
                .to_string();
            Some((id.to_string(), owner))
        })
        .collect()
}

/// The endpoint's model ids, in the endpoint's order.
pub fn parse_ids(raw: &str) -> Vec<String> {
    parse_entries(raw).into_iter().map(|(id, _)| id).collect()
}

/// Fetch `(id, owner)` pairs from a custom endpoint, or `None` when
/// the endpoint is unreachable / didn't answer.
pub async fn fetch_entries(ep: &Endpoint) -> Option<Vec<(String, String)>> {
    let url = format!("{}/v1/models", ep.base_url);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            warn!(error = %e, "endpoint client build failed");
            return None;
        }
    };
    let mut req = client.get(&url);
    if let Some(key) = &ep.api_key {
        // Proxies accept either header; send both so we work with
        // OpenAI-style and Anthropic-style gateways alike.
        req = req
            .bearer_auth(key)
            .header("x-api-key", key.as_str())
            .header("Authorization", format!("Bearer {key}"));
    }
    let resp = match req.send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            warn!(status = %r.status(), url = %url, "endpoint /v1/models rejected");
            return None;
        }
        Err(e) => {
            warn!(error = %e, url = %url, "endpoint /v1/models unreachable");
            return None;
        }
    };
    let text = match resp.text().await {
        Ok(t) => t,
        Err(e) => {
            warn!(error = %e, "endpoint body read failed");
            return None;
        }
    };
    let entries = parse_entries(&text);
    if entries.is_empty() {
        None
    } else {
        Some(entries)
    }
}

/// Cached endpoint entries: the base URL they came from, when they
/// were fetched, and the entries themselves.
type CachedEntries = Option<(String, std::time::Instant, Vec<(String, String)>)>;

/// The process-wide cache of endpoint entries.
///
/// The model list and the display labels both need the same entries,
/// and each call to `GET /api/providers` would otherwise shell out to
/// the user's key helper and hit the endpoint twice. Keyed by base URL
/// so a changed base URL doesn't serve the old list.
fn entries_cache() -> &'static std::sync::Mutex<CachedEntries> {
    use std::sync::OnceLock;
    static CACHE: OnceLock<std::sync::Mutex<CachedEntries>> = OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(None))
}

/// The endpoint entries, freshly fetched or served from the cache.
pub async fn entries(ep: &Endpoint) -> Option<Vec<(String, String)>> {
    {
        let guard = entries_cache()
            .lock()
            .expect("endpoint entries cache poisoned");
        if let Some((base, at, cached)) = guard.as_ref() {
            if base == &ep.base_url && at.elapsed() < crate::models_cache::DEFAULT_TTL {
                return Some(cached.clone());
            }
        }
    }
    let fetched = fetch_entries(ep).await?;
    *entries_cache()
        .lock()
        .expect("endpoint entries cache poisoned") = Some((
        ep.base_url.clone(),
        std::time::Instant::now(),
        fetched.clone(),
    ));
    Some(fetched)
}

/// The endpoint's model ids, or empty when the endpoint didn't answer.
pub async fn model_ids(ep: &Endpoint) -> Vec<String> {
    match entries(ep).await {
        Some(entries) => entries.into_iter().map(|(id, _)| id).collect(),
        None => Vec::new(),
    }
}

/// Drop the cached entries so the next call re-fetches.
///
/// Called by the manual refresh endpoint, alongside
/// [`crate::models_cache::invalidate`].
pub fn invalidate_cache() {
    *entries_cache()
        .lock()
        .expect("endpoint entries cache poisoned") = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The endpoint-entries cache is process-global, so the tests that
    /// touch it run one at a time. `tokio::sync::Mutex` because the
    /// guard is held across awaits.
    async fn entries_lock() -> tokio::sync::MutexGuard<'static, ()> {
        use std::sync::OnceLock;
        static M: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
        M.get_or_init(|| tokio::sync::Mutex::new(())).lock().await
    }

    fn fixture() -> String {
        serde_json::json!({
            "object": "list",
            "data": [
                {"id": "Development", "object": "model", "owned_by": "combo"},
                {"id": "cc/claude-opus-5-5", "object": "model", "owned_by": "cc"},
                {"id": "kimi/kimi-k3", "object": "model", "owned_by": "kimi"},
            ]
        })
        .to_string()
    }

    #[test]
    fn entries_keep_the_endpoint_order() {
        assert_eq!(
            parse_entries(&fixture()),
            vec![
                ("Development".to_string(), "combo".to_string()),
                ("cc/claude-opus-5-5".to_string(), "cc".to_string()),
                ("kimi/kimi-k3".to_string(), "kimi".to_string()),
            ]
        );
    }

    #[test]
    fn entries_empty_on_garbage_so_caller_falls_back() {
        assert!(parse_entries("not json").is_empty());
        assert!(parse_entries("{}").is_empty());
        assert!(parse_entries(r#"{"data":[]}"#).is_empty());
    }

    #[test]
    fn entry_without_owner_gets_an_empty_label() {
        let raw = serde_json::json!({"data": [{"id": "x"}]}).to_string();
        assert_eq!(parse_entries(&raw), vec![("x".to_string(), String::new())]);
    }

    #[test]
    fn ids_are_the_entry_ids_in_order() {
        assert_eq!(
            parse_ids(&fixture()),
            vec![
                "Development".to_string(),
                "cc/claude-opus-5-5".to_string(),
                "kimi/kimi-k3".to_string(),
            ]
        );
    }

    #[test]
    fn base_url_loses_its_trailing_slash() {
        assert_eq!(
            Endpoint::new("http://host:8337/", None).base_url,
            "http://host:8337"
        );
        assert_eq!(
            Endpoint::new("http://host:8337//", None).base_url,
            "http://host:8337"
        );
    }

    #[test]
    fn a_blank_key_is_dropped() {
        assert!(Endpoint::new("http://h", Some("  ".into()))
            .api_key
            .is_none());
        assert!(Endpoint::new("http://h", Some("k".into()))
            .api_key
            .is_some());
    }

    #[tokio::test]
    async fn key_helper_output_is_trimmed() {
        // Helpers commonly print a trailing newline; the key must not
        // carry it into the Authorization header.
        assert_eq!(
            run_key_helper("printf 'sk-abc\\n'").await.as_deref(),
            Some("sk-abc")
        );
        // A failing helper yields no key rather than a broken header.
        assert_eq!(run_key_helper("exit 1").await, None);
        // A helper that prints nothing yields no key.
        assert_eq!(run_key_helper("true").await, None);
    }

    #[tokio::test]
    async fn a_failed_fetch_does_not_poison_the_entries_cache() {
        let _g = entries_lock().await;
        // An unreachable endpoint must leave the cache empty, so the
        // next call retries instead of serving a stale empty list.
        invalidate_cache();
        let ep = Endpoint::new("http://127.0.0.1:1", None);
        assert!(entries(&ep).await.is_none());
        assert!(entries_cache()
            .lock()
            .expect("endpoint entries cache poisoned")
            .is_none());
    }

    #[tokio::test]
    async fn entries_are_cached_per_base_url() {
        let _g = entries_lock().await;
        invalidate_cache();
        let ep = Endpoint::new("http://127.0.0.1:2", None);
        assert!(entries(&ep).await.is_none());

        // Seed the cache under this base URL and confirm a second
        // endpoint with a different base URL doesn't reuse the entry.
        *entries_cache()
            .lock()
            .expect("endpoint entries cache poisoned") = Some((
            ep.base_url.clone(),
            std::time::Instant::now(),
            vec![("cached".to_string(), "cc".to_string())],
        ));
        let other = Endpoint::new("http://127.0.0.1:3", None);
        assert!(entries(&other).await.is_none());

        // The seeded base URL still serves the seeded entries.
        assert_eq!(
            entries(&ep).await,
            Some(vec![("cached".to_string(), "cc".to_string())])
        );
        invalidate_cache();
    }
}
