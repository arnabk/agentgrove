//! Editor file I/O + simple git diff against HEAD.

use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use tokio::fs;

#[derive(Default, Debug)]
pub struct EditorState {
    /// Paths that have been opened in this session (for left-rail history).
    pub open_history: HashSet<PathBuf>,
}

#[derive(Debug, Deserialize)]
pub struct ReadQuery {
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct DeleteQuery {
    pub path: String,
    /// Required to delete a directory (recursive). Keeps a plain
    /// file-delete from ever removing a whole tree by accident; the FE
    /// sets it only after a folder-specific confirmation.
    #[serde(default)]
    pub recursive: bool,
}

#[derive(Debug, Deserialize)]
pub struct TreeQuery {
    pub path: String,
    /// When true, include entries starting with `.` (e.g. `.git`).
    /// Defaults to false.
    #[serde(default)]
    pub show_hidden: bool,
}

#[derive(Debug, Serialize)]
pub struct TreeEntryDto {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Serialize)]
pub struct FileContent {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct WriteBody {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Serialize)]
pub struct DiffResponse {
    pub path: String,
    pub head: String,
    pub working: String,
}

#[derive(Debug, Serialize)]
pub struct TreeEntry {
    pub path: String,
    pub is_dir: bool,
}

pub async fn read(
    State(state): State<AppState>,
    Query(q): Query<ReadQuery>,
) -> Result<Json<FileContent>, (StatusCode, String)> {
    let path = PathBuf::from(&q.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    let content = fs::read_to_string(&path).await.map_err(|e| {
        (
            StatusCode::NOT_FOUND,
            format!("cannot read {}: {e}", path.display()),
        )
    })?;
    state.editor.write().await.open_history.insert(path.clone());
    Ok(Json(FileContent {
        path: q.path,
        content,
    }))
}

/// `GET /api/editor/raw?path=<abs>` — raw bytes for browser-rendered
/// documents and images. Limited to known viewer extensions so this
/// endpoint never becomes a generic binary download.
pub async fn raw(
    Query(q): Query<ReadQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, String)> {
    use axum::{http::header, response::IntoResponse as _};
    let path = PathBuf::from(&q.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    let content_type = match ext.as_deref() {
        Some("pdf") => "application/pdf",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("svg") => "image/svg+xml",
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                "only supported document and image files are served raw".into(),
            ))
        }
    };
    let bytes = fs::read(&path).await.map_err(|e| {
        (
            StatusCode::NOT_FOUND,
            format!("cannot read {}: {e}", path.display()),
        )
    })?;
    // Render in place (not download), named after the file so the
    // viewer's title and "save" use it instead of "raw". Quotes and
    // non-ASCII are dropped to keep the header value valid.
    let name: String = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.pdf")
        .chars()
        .filter(|c| c.is_ascii() && !c.is_ascii_control() && *c != '"' && *c != '\\')
        .collect();
    let disposition = format!("inline; filename=\"{name}\"");
    let mut response = (
        [
            (header::CONTENT_TYPE, content_type.to_string()),
            (header::CONTENT_DISPOSITION, disposition),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
            // The dev UI runs cross-origin-isolated (COEP require-corp, see
            // apps/web/vite.config.ts) on :5173 while the API is :4317. A
            // document framed by such a page must opt in with BOTH headers,
            // or the iframe is blocked (ERR_BLOCKED_BY_RESPONSE).
            (
                header::HeaderName::from_static("cross-origin-resource-policy"),
                "cross-origin".to_string(),
            ),
            (
                header::HeaderName::from_static("cross-origin-embedder-policy"),
                "require-corp".to_string(),
            ),
        ],
        bytes,
    )
        .into_response();
    if ext.as_deref() == Some("svg") {
        // SVG is active XML when opened directly. Keep it renderable in
        // the image viewer without allowing same-origin scripts, network
        // requests, or external images/fonts on direct navigation.
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            header::HeaderValue::from_static(
                "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
            ),
        );
    }
    Ok(response)
}

pub async fn write_file(
    State(_state): State<AppState>,
    Json(body): Json<WriteBody>,
) -> Result<StatusCode, (StatusCode, String)> {
    let path = PathBuf::from(&body.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent).await;
    }
    fs::write(&path, body.content)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn delete_file(
    State(state): State<AppState>,
    Query(q): Query<DeleteQuery>,
) -> Result<StatusCode, (StatusCode, String)> {
    let path = PathBuf::from(&q.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    let md = fs::metadata(&path).await.map_err(|e| {
        (
            StatusCode::NOT_FOUND,
            format!("cannot stat {}: {e}", path.display()),
        )
    })?;
    if md.is_dir() {
        // Directory removal is recursive and higher-blast-radius, so it
        // requires an explicit `recursive=true` (the FE confirms first).
        // Guard against nuking a filesystem root.
        if !q.recursive {
            return Err((
                StatusCode::BAD_REQUEST,
                "path is a directory; pass recursive=true to delete it".into(),
            ));
        }
        if path.parent().is_none() {
            return Err((
                StatusCode::BAD_REQUEST,
                "refusing to delete a filesystem root".into(),
            ));
        }
        fs::remove_dir_all(&path)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        // Drop any open-history entries under the removed tree.
        let mut editor = state.editor.write().await;
        editor.open_history.retain(|p| !p.starts_with(&path));
        return Ok(StatusCode::NO_CONTENT);
    }
    fs::remove_file(&path)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    // Drop it from the open-history set so a stale entry doesn't linger.
    state.editor.write().await.open_history.remove(&path);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn diff(Query(q): Query<ReadQuery>) -> Result<Json<DiffResponse>, (StatusCode, String)> {
    let path = PathBuf::from(&q.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    let working = fs::read_to_string(&path).await.unwrap_or_default();
    // HEAD content: ask git for the blob at HEAD for this file. If the
    // file is untracked, HEAD is empty string. We invoke git in the
    // file's parent dir.
    let parent = path.parent().unwrap_or(&path).to_path_buf();
    let rel = path
        .strip_prefix(&parent)
        .unwrap_or(&path)
        .to_string_lossy()
        .into_owned();
    let head = match tokio::process::Command::new("git")
        .args(["show", &format!("HEAD:./{rel}")])
        .current_dir(&parent)
        .output()
        .await
    {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).into_owned(),
        _ => String::new(),
    };
    Ok(Json(DiffResponse {
        path: q.path,
        head,
        working,
    }))
}

pub async fn tree(
    Query(q): Query<TreeQuery>,
) -> Result<Json<Vec<TreeEntryDto>>, (StatusCode, String)> {
    let path = PathBuf::from(&q.path);
    if !path.is_absolute() {
        return Err((StatusCode::BAD_REQUEST, "path must be absolute".into()));
    }
    let mut entries = Vec::<TreeEntryDto>::new();
    let mut rd = fs::read_dir(&path)
        .await
        .map_err(|e| (StatusCode::NOT_FOUND, e.to_string()))?;
    while let Ok(Some(e)) = rd.next_entry().await {
        let name = e.file_name().to_string_lossy().into_owned();
        if !q.show_hidden && name.starts_with('.') {
            continue;
        }
        let md = match e.metadata().await {
            Ok(m) => m,
            Err(_) => continue,
        };
        entries.push(TreeEntryDto {
            name,
            path: e.path().to_string_lossy().into_owned(),
            is_dir: md.is_dir(),
        });
    }
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(Json(entries))
}

#[allow(dead_code)]
pub async fn history(State(state): State<AppState>) -> Json<Vec<String>> {
    let s = state.editor.read().await;
    Json(
        s.open_history
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect(),
    )
}
