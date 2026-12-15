import { buildModelOptions } from "@/core/lib/modelOptions";
import { For, Show, createEffect, createMemo, createSignal, onMount } from "solid-js";
import { api, type ChatView, type SlashCommand } from "@/core/api/client";
import { state } from "@/core/stores/app";
import Select, { type SelectOption } from "@/ui/Select";

/** Per-chat configuration dialog: model, effort, slash-commands.
 *  Mounted from inside ChatPane when the user clicks the provider
 *  chip in the chat-tab strip. Changes round-trip through the BE's
 *  PATCH /api/chats/:id route. */
interface Props {
  chat: ChatView;
  onClose: () => void;
  /** Called with the updated ChatView after any save. */
  onUpdated: (chat: ChatView) => void;
  /** Called when the user picks a slash-command. Caller inserts it
   *  into the chat input. */
  onInsertCommand: (name: string) => void;
}

/** Effort levels Claude's CLI recognises. Other providers may
 *  ignore the field entirely. */
const EFFORT_LEVELS = [
  { value: "", label: "Default (provider decides)" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];

export default function ChatSettingsDialog(props: Props) {
  const [provider, setProvider] = createSignal(props.chat.provider);
  const [model, setModel] = createSignal(props.chat.model);
  const [effort, setEffort] = createSignal(props.chat.effort ?? "");
  const [commands, setCommands] = createSignal<SlashCommand[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal<string | null>(null);

  // Keep the edit controls in sync with the chat's SAVED state. A save
  // round-trips through the BE and the parent then updates props.chat;
  // without this, the local signals (seeded once at creation) keep
  // showing the pre-save value, so the controls appear to "revert" to
  // the old provider/model right after Save even though persistence
  // succeeded (reopening the dialog — a fresh instance — showed the new
  // value).
  //
  // Re-seed provider+model whenever the SAVED provider/model change
  // (after a Save) or the chat is switched (id changes). Deliberately
  // does NOT track effort, so auto-saving effort below can't reset an
  // in-progress, unsaved provider/model pick.
  createEffect(() => {
    void props.chat.id;
    setProvider(props.chat.provider);
    setModel(props.chat.model);
  });

  // Effort auto-saves on change (saveEffort); mirror the saved value so
  // a chat switch or external update is reflected in the control.
  createEffect(() => {
    setEffort(props.chat.effort ?? "");
  });

  // User-selectable providers: hide the test-only `fake` provider
  // (same policy as the new-chat dialog) and show installed ones
  // first. The current chat's provider is always included even if it
  // somehow isn't in the live list, so the picker never strands the
  // user on a blank value.
  const providerList = createMemo(() => {
    const list = state.providers.filter((p) => p.id !== "fake" || p.id === props.chat.provider);
    return [...list].sort((a, b) => Number(b.available) - Number(a.available));
  });

  const activeProvider = () => providerList().find((p) => p.id === provider());

  // Curated model list for the currently-picked provider, mirroring
  // the composer's dropdown so switching provider immediately surfaces
  // that agent's models instead of an opaque text box. The current
  // model is always included even if it isn't in the curated set (a
  // custom/legacy id) so the Select never renders a blank trigger.
  const modelOptions = createMemo<SelectOption[]>(() => {
    const p = activeProvider();
    const list = [...(p?.models ?? [])];
    const cur = model().trim();
    if (cur && !list.includes(cur)) list.push(cur);
    return buildModelOptions(list, p?.model_labels);
  });

  const providerOptions = (): SelectOption[] =>
    providerList().map((p) => {
      const opt: SelectOption = {
        value: p.id,
        label: p.available ? p.label : `${p.label} (not installed)`,
      };
      const hint = p.available ? (p.version ? `v${p.version}` : undefined) : "missing CLI";
      if (hint) opt.hint = hint;
      return opt;
    });

  const providerChanged = () => provider() !== props.chat.provider;

  // When the user picks a different provider, snap the model to that
  // provider's default — the previous alias (e.g. Claude's `sonnet`)
  // usually isn't valid for a different agent CLI. The two are then
  // saved together so the BE clears the stale session atomically.
  function onPickProvider(id: string) {
    setProvider(id);
    const p = providerList().find((x) => x.id === id);
    if (p) setModel(id === props.chat.provider ? props.chat.model : p.default_model);
    setErr(null);
  }

  onMount(() => {
    void (async () => {
      try {
        // Pass project_id so user-authored project-scoped commands
        // (`<project>/.claude/commands/*.md`) appear alongside the
        // built-ins.
        const cmds = await api.listProviderCommands(props.chat.provider, props.chat.project_id);
        setCommands(cmds);
      } catch (e) {
        // Slash commands are optional — non-fatal.
        setErr(e instanceof Error ? e.message : String(e));
      }
    })();
  });

  async function saveModel() {
    const trimmed = model().trim();
    if (!trimmed) {
      setErr("Model cannot be empty.");
      return;
    }
    // Block a switch to a provider whose CLI isn't installed — the
    // next turn would just error out. Unchanged provider is always
    // fine (we're only touching the model).
    const ap = activeProvider();
    if (providerChanged() && ap && !ap.available) {
      setErr(`${ap.label} CLI is not installed. See ${ap.install_hint}`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const patch: { provider?: string; model: string } = { model: trimmed };
      if (providerChanged()) patch.provider = provider();
      const updated = await api.updateChat(props.chat.id, patch);
      props.onUpdated(updated);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveEffort(v: string) {
    setEffort(v);
    setBusy(true);
    setErr(null);
    try {
      // Empty string -> null (clear), otherwise set.
      const updated = await api.updateChat(props.chat.id, {
        effort: v ? v : null,
      });
      props.onUpdated(updated);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chat settings"
      data-testid="chat-settings-dialog"
    >
      <div class="absolute inset-0 bg-black/60" onClick={() => !busy() && props.onClose()} />
      <div class="relative w-full max-w-md rounded-xl border border-border bg-bg-1 shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
        <header class="flex items-center justify-between px-5 py-3 border-b border-border">
          <div>
            <h3 class="text-[14px] font-semibold tracking-tight">Chat settings</h3>
            <p class="text-[11.5px] text-fg-subtle">
              Switch the agent or model for upcoming turns. Changing the provider or model starts a
              fresh session (resume tokens are provider- and model-specific); recent context is
              replayed into the next turn so the conversation continues.
            </p>
          </div>
          <button
            type="button"
            class="ag-btn ag-btn-ghost ag-btn-icon"
            onClick={() => props.onClose()}
            aria-label="Close"
            data-testid="chat-settings-close"
          >
            ✕
          </button>
        </header>

        <div class="px-5 py-4 space-y-5 overflow-y-auto">
          <div>
            <label class="block text-[12.5px] font-medium text-fg mb-1">Provider</label>
            <p class="text-[11.5px] text-fg-subtle mb-2">
              The agent CLI AgentGrove launches for this chat. Switching it resets the model to the
              new provider's default.
            </p>
            <Select
              value={provider()}
              options={providerOptions()}
              onChange={onPickProvider}
              disabled={busy()}
              ariaLabel="Provider"
              testId="chat-settings-provider"
            />
            <Show when={providerChanged() && activeProvider() && !activeProvider()!.available}>
              <p class="mt-1.5 text-[11.5px] text-fg-subtle">
                {activeProvider()!.label} isn't installed. See{" "}
                <a
                  class="underline hover:text-accent"
                  href={activeProvider()!.install_hint}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  install instructions
                </a>
                .
              </p>
            </Show>
          </div>

          <div>
            <label class="block text-[12.5px] font-medium text-fg mb-1">Model</label>
            <p class="text-[11.5px] text-fg-subtle mb-2">
              Pick one of the provider's models below, or type a provider alias (e.g.{" "}
              <code class="font-mono">sonnet</code>, <code class="font-mono">opus</code>) or full
              model id.
            </p>
            <Show when={modelOptions().length > 0}>
              <div class="mb-2">
                <Select
                  value={model()}
                  options={modelOptions()}
                  onChange={(v) => setModel(v)}
                  disabled={busy()}
                  ariaLabel="Model"
                  testId="chat-settings-model-select"
                />
              </div>
            </Show>
            <div class="flex gap-2">
              <input
                class="ag-input font-mono flex-1"
                value={model()}
                onInput={(e) => setModel(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveModel();
                  }
                }}
                disabled={busy()}
                data-testid="chat-settings-model"
              />
              <button
                class="ag-btn ag-btn-primary"
                onClick={() => void saveModel()}
                disabled={
                  busy() ||
                  (!providerChanged() && model().trim() === props.chat.model) ||
                  model().trim() === ""
                }
                data-testid="chat-settings-save-model"
              >
                Save
              </button>
            </div>
          </div>

          <div>
            <label class="block text-[12.5px] font-medium text-fg mb-1">Thinking effort</label>
            <p class="text-[11.5px] text-fg-subtle mb-2">
              Reserved budget for the model's reasoning. Higher values produce more thorough answers
              but cost more tokens. Only Claude uses this today.
            </p>
            <Select
              value={effort()}
              options={EFFORT_LEVELS}
              onChange={(v) => void saveEffort(v)}
              disabled={busy()}
              ariaLabel="Thinking effort"
              testId="chat-settings-effort"
            />
          </div>

          <Show when={commands().length > 0}>
            <div>
              <label class="block text-[12.5px] font-medium text-fg mb-1">Slash commands</label>
              <p class="text-[11.5px] text-fg-subtle mb-2">
                Built-in commands the provider's CLI exposes. Click to drop one into the chat input.
              </p>
              <ul class="space-y-1">
                <For each={commands()}>
                  {(c) => (
                    <li>
                      <button
                        type="button"
                        class="w-full text-left px-3 py-1.5 rounded hover:bg-bg-2 border border-border"
                        onClick={() => props.onInsertCommand(c.name)}
                        data-testid={`chat-settings-command-${c.name}`}
                      >
                        <span class="font-mono text-fg">/{c.name}</span>
                        <span class="ml-2 text-[11.5px] text-fg-subtle">{c.description}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <Show when={err()}>
            <p class="text-[12px] text-danger" data-testid="chat-settings-error">
              {err()}
            </p>
          </Show>
        </div>

        <footer class="flex items-center justify-end px-5 py-3 border-t border-border">
          <button
            class="ag-btn ag-btn-primary"
            onClick={() => props.onClose()}
            data-testid="chat-settings-done"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
