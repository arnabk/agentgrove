//! E2E for editor + terminal routes.

use crate::support::BeHarness;
use serde_json::{json, Value};

#[tokio::test]
async fn editor_read_write_roundtrip() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let f = dir.path().join("foo.txt");

    // Write.
    let w = h
        .post_auth("/api/editor/file")
        .json(&json!({
            "path": f.to_string_lossy(),
            "content": "hello editor"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(w.status(), 204);

    // Read.
    let r = h
        .get_auth(&format!(
            "/api/editor/file?path={}",
            urlencoding::encode(&f.to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    let body: Value = r.json().await.unwrap();
    assert_eq!(body["content"], "hello editor");
}

#[tokio::test]
async fn editor_raw_serves_pdf_bytes_and_refuses_other_files() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let pdf = dir.path().join("doc.PDF");
    let bytes: &[u8] = b"%PDF-1.4\n\xff\x00binary\n%%EOF";
    std::fs::write(&pdf, bytes).unwrap();
    let txt = dir.path().join("secret.txt");
    std::fs::write(&txt, "not a pdf").unwrap();
    let raw = |p: &std::path::Path| {
        format!(
            "/api/editor/raw?path={}",
            urlencoding::encode(&p.to_string_lossy())
        )
    };

    // PDF (any extension case): exact bytes, rendered inline.
    let r = h.get_auth(&raw(&pdf)).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["content-type"], "application/pdf");
    assert_eq!(
        r.headers()["content-disposition"],
        "inline; filename=\"doc.PDF\""
    );
    // Needed to embed it from the cross-origin-isolated dev UI.
    assert_eq!(r.headers()["cross-origin-resource-policy"], "cross-origin");
    assert_eq!(r.headers()["cross-origin-embedder-policy"], "require-corp");
    assert_eq!(r.bytes().await.unwrap().as_ref(), bytes);

    // DOCX: served for the FE's in-browser converter.
    let docx = dir.path().join("spec.docx");
    std::fs::write(&docx, b"PK\x03\x04docx").unwrap();
    let r = h.get_auth(&raw(&docx)).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(
        r.headers()["content-type"],
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert_eq!(r.bytes().await.unwrap().as_ref(), b"PK\x03\x04docx");

    // Anything else is refused, so this isn't a generic file download.
    let r = h.get_auth(&raw(&txt)).send().await.unwrap();
    assert_eq!(r.status(), 400);

    // Missing file → 404.
    let r = h
        .get_auth(&raw(&dir.path().join("missing.pdf")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 404);
}

#[tokio::test]
async fn editor_raw_serves_image_bytes() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let png = dir.path().join("pixel.PNG");
    let bytes: &[u8] = b"\x89PNG\r\n\x1a\n\x00binary";
    std::fs::write(&png, bytes).unwrap();
    let raw = format!(
        "/api/editor/raw?path={}",
        urlencoding::encode(&png.to_string_lossy())
    );

    let r = h.get_auth(&raw).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["content-type"], "image/png");
    assert_eq!(
        r.headers()["content-disposition"],
        "inline; filename=\"pixel.PNG\""
    );
    assert_eq!(r.bytes().await.unwrap().as_ref(), bytes);
}

#[tokio::test]
async fn editor_raw_svg_disables_scripts_and_external_resources() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let svg = dir.path().join("active.svg");
    std::fs::write(
        &svg,
        r#"<svg xmlns="http://www.w3.org/2000/svg"><script>fetch('/api/chats')</script><image href="https://example.com/track.png"/></svg>"#,
    )
    .unwrap();
    let raw = format!(
        "/api/editor/raw?path={}",
        urlencoding::encode(&svg.to_string_lossy())
    );

    let r = h.get_auth(&raw).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["content-type"], "image/svg+xml");
    let csp = r.headers()["content-security-policy"].to_str().unwrap();
    assert!(csp.contains("default-src 'none'"), "csp: {csp}");
    assert!(csp.contains("script-src 'none'"), "csp: {csp}");
    assert!(csp.contains("img-src data:"), "csp: {csp}");
}

#[tokio::test]
async fn editor_delete_file_removes_it() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let f = dir.path().join("gone.txt");
    std::fs::write(&f, "bye").unwrap();

    let del = h
        .delete_auth(&format!(
            "/api/editor/file?path={}",
            urlencoding::encode(&f.to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(del.status(), 204);
    assert!(!f.exists(), "file should be gone from disk");

    // Deleting again → 404 (already gone).
    let again = h
        .delete_auth(&format!(
            "/api/editor/file?path={}",
            urlencoding::encode(&f.to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(again.status(), 404);
}

#[tokio::test]
async fn editor_delete_directory_requires_recursive() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    let sub = dir.path().join("subdir");
    std::fs::create_dir(&sub).unwrap();
    std::fs::write(sub.join("inner.txt"), "x").unwrap();

    // Without recursive=true, a directory delete is refused (guards a
    // plain file-delete from nuking a tree).
    let refused = h
        .delete_auth(&format!(
            "/api/editor/file?path={}",
            urlencoding::encode(&sub.to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(refused.status(), 400, "dir delete needs recursive=true");
    assert!(sub.exists(), "directory must be left intact");

    // With recursive=true, the folder and its contents are removed.
    let ok = h
        .delete_auth(&format!(
            "/api/editor/file?path={}&recursive=true",
            urlencoding::encode(&sub.to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(ok.status(), 204);
    assert!(
        !sub.exists(),
        "directory should be gone after recursive delete"
    );
}

#[tokio::test]
async fn editor_tree_lists_entries() {
    let h = BeHarness::start().await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.txt"), "x").unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    let r = h
        .get_auth(&format!(
            "/api/editor/tree?path={}",
            urlencoding::encode(&dir.path().to_string_lossy())
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    let arr: Value = r.json().await.unwrap();
    assert_eq!(arr.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn terminal_spawn_write_history() {
    let h = BeHarness::start().await;
    let res = h
        .post_auth("/api/terminals")
        .json(&json!({"cols": 80, "rows": 24}))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200);
    let term: Value = res.json().await.unwrap();
    let id = term["id"].as_str().unwrap().to_owned();

    let w = h
        .post_auth(&format!("/api/terminals/{id}/write"))
        .json(&json!({"data": "echo hi\n"}))
        .send()
        .await
        .unwrap();
    assert_eq!(w.status(), 204);

    // Give the shell a moment to echo.
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;

    let hist = h
        .get_auth(&format!("/api/terminals/{id}/history"))
        .send()
        .await
        .unwrap();
    assert_eq!(hist.status(), 200);

    let del = h
        .delete_auth(&format!("/api/terminals/{id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(del.status(), 204);
}

#[tokio::test]
async fn terminal_status_reports_exited_after_shell_exit() {
    let h = BeHarness::start().await;
    let res = h
        .post_auth("/api/terminals")
        .json(&json!({"cols": 80, "rows": 24}))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200);
    let term: Value = res.json().await.unwrap();
    let id = term["id"].as_str().unwrap().to_owned();

    // Initially not exited.
    let s0 = h
        .get_auth(&format!("/api/terminals/{id}/status"))
        .send()
        .await
        .unwrap();
    assert_eq!(s0.status(), 200);
    let s0_body: Value = s0.json().await.unwrap();
    assert_eq!(s0_body["exited"], false);

    // Send EOF / exit to shell; either causes the PTY to close.
    let w = h
        .post_auth(&format!("/api/terminals/{id}/write"))
        .json(&json!({"data": "exit\n"}))
        .send()
        .await
        .unwrap();
    assert_eq!(w.status(), 204);

    // Poll status for the shell to report it exited. The budget is
    // generous (up to ~8s) because under the full e2e suite's parallel
    // load the PTY child can take a while to be reaped — a shorter
    // window made this test flaky (passed in isolation, timed out under
    // load). This is purely test timing, not a product concern.
    let mut exited = false;
    for _ in 0..80 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let s = h
            .get_auth(&format!("/api/terminals/{id}/status"))
            .send()
            .await
            .unwrap();
        if s.status() == 200 {
            let body: Value = s.json().await.unwrap();
            if body["exited"] == true {
                exited = true;
                break;
            }
        }
    }
    assert!(
        exited,
        "expected terminal to report exited=true after shell exit"
    );

    // Status for unknown id is 404.
    let nf = h
        .get_auth("/api/terminals/does-not-exist/status")
        .send()
        .await
        .unwrap();
    assert_eq!(nf.status(), 404);
}
