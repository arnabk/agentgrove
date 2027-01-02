import { For, Show, createEffect, createSignal } from "solid-js";
import type { Prompt } from "@/core/api/client";
import { assistantText } from "@/core/chat/chatStream";

function excerpt(text: string, max = 220): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Deterministic resume brief: only facts already present in the loaded chat. */
export default function ChatBrief(props: {
  chatId: string;
  title: string;
  prompts: Prompt[];
  liveTokens: Record<string, string>;
  streaming: boolean;
  onJump: (promptId: string) => void;
}) {
  const storageKey = () => `ag-chat-brief:${props.chatId}`;
  const [collapsed, setCollapsed] = createSignal(false);
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  createEffect(() => {
    setCollapsed(localStorage.getItem(storageKey()) === "1");
    setOutlineOpen(false);
  });
  const lastPrompt = () => props.prompts[props.prompts.length - 1];
  const latestAssistant = () => {
    for (let i = props.prompts.length - 1; i >= 0; i--) {
      const prompt = props.prompts[i]!;
      const text = assistantText(prompt, props.liveTokens);
      if (text.trim()) {
        const blocks = text.trim().split(/\n\s*\n/);
        return blocks[blocks.length - 1]!;
      }
    }
    return props.streaming
      ? "The agent is working; no response text yet."
      : "No assistant update yet.";
  };
  function toggleCollapsed() {
    const next = !collapsed();
    setCollapsed(next);
    localStorage.setItem(storageKey(), next ? "1" : "0");
  }

  return (
    <Show when={props.prompts.length > 0}>
      <section class="shrink-0 border-b border-border bg-bg-1 px-4 py-2" data-testid="chat-brief">
        <div class="flex items-center gap-2">
          <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
            Chat brief
          </span>
          <Show when={props.streaming}>
            <span class="flex items-center gap-1 text-[10.5px] text-accent">
              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> Working
            </span>
          </Show>
          <button
            type="button"
            class="ml-auto text-[11px] text-fg-subtle hover:text-fg"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed()}
            data-testid="chat-brief-toggle"
          >
            {collapsed() ? "Expand" : "Collapse"}
          </button>
        </div>
        <Show when={!collapsed()}>
          <dl class="mt-1.5 grid gap-x-4 gap-y-1 text-[11.5px] leading-snug grid-cols-[auto_minmax(0,1fr)]">
            <dt class="text-fg-subtle">Goal</dt>
            <dd class="min-w-0 truncate text-fg" title={props.title} data-testid="chat-brief-goal">
              {props.title || "Untitled chat"}
            </dd>
            <dt class="text-fg-subtle">Last request</dt>
            <dd
              class="min-w-0 truncate text-fg-muted"
              title={lastPrompt()?.content ?? ""}
              data-testid="chat-brief-request"
            >
              {excerpt(lastPrompt()?.content ?? "", 180)}
            </dd>
            <dt class="text-fg-subtle">Where we left off</dt>
            <dd
              class="min-w-0 truncate text-fg-muted"
              title={latestAssistant()}
              data-testid="chat-brief-update"
            >
              {excerpt(latestAssistant())}
            </dd>
          </dl>
          <button
            type="button"
            class="mt-1.5 text-[11px] text-accent hover:underline"
            onClick={() => setOutlineOpen(!outlineOpen())}
            aria-expanded={outlineOpen()}
            data-testid="chat-brief-outline-toggle"
          >
            Requests ({props.prompts.length})
          </button>
          <Show when={outlineOpen()}>
            <ol
              class="mt-1 max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border bg-bg-2 p-1"
              data-testid="chat-brief-outline"
            >
              <For each={props.prompts}>
                {(prompt) => (
                  <li>
                    <button
                      type="button"
                      class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-bg-3"
                      onClick={() => {
                        setOutlineOpen(false);
                        props.onJump(prompt.id);
                      }}
                      data-testid={`chat-brief-jump-${prompt.id}`}
                    >
                      <span class="shrink-0 font-mono text-fg-subtle">#{prompt.seq}</span>
                      <span class="truncate">{prompt.content}</span>
                    </button>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </Show>
      </section>
    </Show>
  );
}
