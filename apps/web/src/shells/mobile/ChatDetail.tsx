import { For, Show } from "solid-js";
import type { ChatSession } from "@/core/chat/createChatSession";
import ChatThread from "@/shells/mobile/ChatThread";
import Composer from "@/shells/mobile/Composer";
import ChatBrief from "@/features/chat/ChatBrief";

/**
 * One open conversation: thread plus composer.
 *
 * Split from ChatView purely for bundling. Everything expensive about
 * mobile chat lives below this line — Tiptap, marked and DOMPurify —
 * so keeping it behind a lazy boundary means the chat *list* paints
 * without any of it. Opening a conversation is a deliberate tap, which
 * is a fine moment to fetch a chunk.
 */
export default function ChatDetail(props: { session: ChatSession }) {
  return (
    <div class="flex h-full flex-col" data-testid="mobile-chat-view">
      <Show when={props.session.error()}>
        <div
          class="flex items-start gap-2 border-b border-danger/40 bg-danger/10 px-4 py-2 text-[12.5px] text-danger"
          data-testid="mobile-chat-error"
        >
          <span class="min-w-0 flex-1 break-words">{props.session.error()}</span>
          <button
            type="button"
            class="shrink-0 opacity-80"
            onClick={props.session.clearError}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      </Show>

      <Show when={props.session.store.view && props.session.store.prompts.length > 0}>
        <ChatBrief
          chatId={props.session.store.view!.id}
          title={props.session.store.view!.title}
          prompts={props.session.store.prompts}
          liveTokens={props.session.store.liveTokens}
          streaming={props.session.isStreaming()}
          onJump={(promptId) => {
            document
              .querySelector(`[data-testid="mobile-prompt-${promptId}"]`)
              ?.scrollIntoView({ block: "start" });
          }}
        />
      </Show>

      <ChatThread session={props.session} />

      <Show when={(props.session.queue()?.items.length ?? 0) > 0}>
        <section
          class="max-h-36 shrink-0 overflow-y-auto border-t border-border bg-bg-1 px-4 py-2"
          data-testid="mobile-queue"
          aria-label="Queued messages"
        >
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
            Queued ({props.session.queue()?.items.length})
          </p>
          <For each={props.session.queue()?.items ?? []}>
            {(item) => (
              <div
                class="flex min-h-11 items-center gap-2 border-t border-border/60 py-1 first:border-t-0"
                data-testid={`mobile-queue-item-${item.id}`}
              >
                <span class="min-w-0 flex-1 truncate text-[12px] text-fg-muted">{item.body}</span>
                <Show
                  when={item.status === "pending"}
                  fallback={<span class="text-[11px] text-fg-subtle">Sending…</span>}
                >
                  <button
                    type="button"
                    class="ag-btn ag-btn-primary ag-btn-sm min-h-11 shrink-0"
                    onClick={() => void props.session.dispatchQueued(item.id)}
                    data-testid={`mobile-queue-send-${item.id}`}
                  >
                    Send now
                  </button>
                </Show>
              </div>
            )}
          </For>
        </section>
      </Show>

      <Composer
        streaming={props.session.isStreaming()}
        onSend={(body) => void props.session.send(body)}
        onStop={() => void props.session.stop()}
      />
    </div>
  );
}
