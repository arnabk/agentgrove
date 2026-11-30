import { Show, createResource } from "solid-js";
import DOMPurify from "dompurify";
import { api } from "@/core/api/client";

/**
 * Read-only DOCX viewer. Browsers can't render Word files, so the bytes
 * are converted to semantic HTML (headings, lists, tables, images) with
 * mammoth, sanitized, and styled with the same `.ag-prose` typography
 * as the markdown preview. mammoth is loaded on first use so it stays
 * out of the main bundle.
 *
 * ponytail: mammoth keeps structure, not page layout (no exact fonts,
 * margins, headers/footers). Swap in docx-preview if faithful page
 * rendering is ever needed.
 */
export default function DocxView(props: { path: string }) {
  const [html] = createResource(
    () => props.path,
    async (path) => {
      const [{ default: mammoth }, bytes] = await Promise.all([
        import("mammoth"),
        api.docxBytes(path),
      ]);
      const out = await mammoth.convertToHtml({ arrayBuffer: bytes });
      return DOMPurify.sanitize(out.value);
    },
  );
  return (
    <div class="absolute inset-0 overflow-auto bg-bg" data-testid="editor-docx-view">
      <Show when={html.error}>
        <p class="px-8 py-6 text-[13px] text-danger">
          Couldn't open this document: {String(html.error)}
        </p>
      </Show>
      <Show when={html.loading}>
        <p class="px-8 py-6 text-[13px] text-fg-subtle">Loading document…</p>
      </Show>
      <Show when={html()}>
        {(h) => (
          <div
            class="ag-prose max-w-3xl mx-auto px-8 py-6"
            // eslint-disable-next-line solid/no-innerhtml -- output is sanitized through DOMPurify above
            innerHTML={h()}
          />
        )}
      </Show>
    </div>
  );
}
