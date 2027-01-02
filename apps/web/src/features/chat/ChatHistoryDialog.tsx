import { For, Show, createEffect, createSignal, onMount } from "solid-js";
import { api, type Chat } from "@/core/api/client";
import { addChatTab } from "@/core/stores/app";

interface Props {
  projectId: string;
  worktreeId?: string | null | undefined;
  onClose: () => void;
  onRestored?: (chat: Chat) => void;
}

export default function ChatHistoryDialog(props: Props) {
  const [query, setQuery] = createSignal("");
  const [showDeleted, setShowDeleted] = createSignal(false);
  const [items, setItems] = createSignal<Chat[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal<string | null>(null);
  const [busyId, setBusyId] = createSignal<string | null>(null);

  let refreshGeneration = 0;
  async function refresh() {
    const generation = ++refreshGeneration;
    const deleted = showDeleted();
    setLoading(true);
    setErr(null);
    try {
      const params: { projectId?: string; worktreeId?: string; q?: string } = {
        projectId: props.projectId,
      };
      if (props.worktreeId) params.worktreeId = props.worktreeId;
      const q = query().trim();
      let nextItems: Chat[];
      if (deleted) {
        if (q) params.q = q;
        nextItems = await api.listChatHistory(params);
      } else {
        const needle = q.toLowerCase();
        const scope = props.worktreeId ?? null;
        const list = await api.listProjectChats(props.projectId);
        nextItems = list
          .filter(
            (chat) =>
              (chat.worktree_id ?? null) === scope &&
              (!needle || chat.title.toLowerCase().includes(needle)),
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
      }
      if (generation !== refreshGeneration || deleted !== showDeleted()) return;
      setItems(nextItems);
    } catch (e) {
      if (generation === refreshGeneration) setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (generation === refreshGeneration) setLoading(false);
    }
  }

  onMount(() => void refresh());

  let timer: number | undefined;
  createEffect(() => {
    query();
    showDeleted();
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 300) as unknown as number;
  });

  async function restore(id: string) {
    setBusyId(id);
    setErr(null);
    try {
      const chat = await api.restoreChat(id);
      addChatTab({ id: chat.id, title: chat.title });
      props.onRestored?.(chat);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  function open(chat: Chat) {
    addChatTab({ id: chat.id, title: chat.title });
    props.onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chats"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      data-testid="chat-history-dialog"
    >
      <div class="absolute inset-0 bg-black/60" onClick={() => props.onClose()} />
      <div class="relative w-full max-w-lg rounded-xl border border-border bg-bg-1 shadow-2xl overflow-hidden flex flex-col max-h-[70vh]">
        <header class="flex items-center justify-between px-5 py-3 border-b border-border">
          <h2 class="text-[15px] font-semibold tracking-tight">Chats</h2>
          <button
            type="button"
            class="ag-btn ag-btn-ghost ag-btn-icon"
            onClick={() => props.onClose()}
            aria-label="Close"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </header>

        <div class="flex gap-2 px-5 pt-3">
          <button
            type="button"
            class="ag-btn ag-btn-sm"
            classList={{ "ag-btn-primary": !showDeleted(), "ag-btn-ghost": showDeleted() }}
            aria-pressed={!showDeleted()}
            onClick={() => {
              setItems([]);
              setShowDeleted(false);
            }}
            data-testid="chat-active-tab"
          >
            Active
          </button>
          <button
            type="button"
            class="ag-btn ag-btn-sm"
            classList={{ "ag-btn-primary": showDeleted(), "ag-btn-ghost": !showDeleted() }}
            aria-pressed={showDeleted()}
            onClick={() => {
              setItems([]);
              setShowDeleted(true);
            }}
            data-testid="chat-deleted-tab"
          >
            Deleted
          </button>
        </div>

        <div class="px-5 py-3 border-b border-border">
          <input
            class="ag-input w-full"
            placeholder="Search by title…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            autofocus
            data-testid="chat-history-search"
          />
        </div>

        <div class="flex-1 overflow-y-auto -mx-2 px-2">
          <Show when={err()}>
            <p class="text-danger text-[12.5px] px-3 py-2">{err()}</p>
          </Show>

          <Show when={!loading() && items().length === 0}>
            <Show when={loading()}>
              <p class="text-center text-[12.5px] text-fg-subtle py-6">Loading…</p>
            </Show>
            <p class="text-center text-[12.5px] text-fg-subtle py-6 italic">
              {showDeleted() ? "No deleted chats found." : "No active chats found."}
            </p>
          </Show>

          <ul class="space-y-2 py-3">
            <For each={items()}>
              {(chat) => (
                <li
                  class="rounded-lg border border-border bg-bg-2 px-4 py-3 flex items-center gap-3"
                  data-testid={`chat-history-row-${chat.id}`}
                >
                  <div class="flex-1 min-w-0">
                    <p class="text-[13px] font-medium truncate">{chat.title}</p>
                    <p class="text-[11px] text-fg-subtle mt-0.5">
                      {chat.provider} / {chat.model}
                      {" · "}
                      {new Date(chat.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    class="ag-btn ag-btn-primary ag-btn-sm shrink-0"
                    disabled={showDeleted() && busyId() === chat.id}
                    onClick={() => {
                      if (showDeleted()) void restore(chat.id);
                      else open(chat);
                    }}
                    data-testid={
                      showDeleted() ? `chat-history-restore-${chat.id}` : `chat-open-${chat.id}`
                    }
                  >
                    {showDeleted() ? "Restore" : "Open"}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </div>

        <footer class="flex items-center justify-end px-5 py-3 border-t border-border">
          <button type="button" class="ag-btn ag-btn-primary" onClick={() => props.onClose()}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
