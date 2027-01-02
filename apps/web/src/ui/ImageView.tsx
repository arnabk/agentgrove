import { Show, createSignal } from "solid-js";
import { api } from "@/core/api/client";

/** Read-only image preview for the shared file editor pane. */
export default function ImageView(props: { path: string }) {
  const [mode, setMode] = createSignal<"fit" | "actual">("fit");
  return (
    <div class="absolute inset-0 overflow-hidden bg-bg" data-testid="editor-image-view">
      <div class="absolute right-3 top-3 z-10 flex overflow-hidden rounded-md border border-border bg-bg-1 text-[11px] shadow-lg">
        <button
          type="button"
          class="px-2.5 py-1.5"
          classList={{ "bg-bg-3 text-fg": mode() === "fit", "text-fg-subtle": mode() !== "fit" }}
          aria-pressed={mode() === "fit"}
          onClick={() => setMode("fit")}
          data-testid="editor-image-fit"
        >
          Fit
        </button>
        <button
          type="button"
          class="border-l border-border px-2.5 py-1.5"
          classList={{
            "bg-bg-3 text-fg": mode() === "actual",
            "text-fg-subtle": mode() !== "actual",
          }}
          aria-pressed={mode() === "actual"}
          onClick={() => setMode("actual")}
          data-testid="editor-image-actual"
        >
          Actual size
        </button>
      </div>
      <div class="h-full w-full overflow-auto p-4">
        <div
          class="min-h-full min-w-full"
          classList={{ "flex h-full items-center justify-center": mode() === "fit" }}
        >
          <Show when={props.path} keyed>
            {(path) => (
              <img
                src={api.rawFileUrl(path)}
                alt={path.split("/").pop() ?? path}
                class="select-none"
                classList={{
                  "h-full w-full object-contain": mode() === "fit",
                  "max-w-none": mode() === "actual",
                }}
                draggable={false}
                data-testid="editor-image"
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
