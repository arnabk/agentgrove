import { buildModelOptions } from "@/core/lib/modelOptions";
import { For, Show, createEffect, createSignal, createMemo, onCleanup, onMount } from "solid-js";
import { produce } from "solid-js/store";
import {
  api,
  type AuthMe,
  type PromptTemplate,
  type ProviderDescriptor,
  type Theme,
} from "@/core/api/client";
import {
  DEFAULT_MONO_FONT,
  DEFAULT_UI_FONT,
  FONT_FAMILY_PRESETS,
  MONO_FAMILY_PRESETS,
  latestVersion,
  saveSettings,
  setSettingsOpen,
  setState,
  setTheme as applyTheme,
  settingsOpen,
  state,
} from "@/core/stores/app";
import Select from "@/ui/Select";
import Slider from "@/ui/Slider";
import IntegrationsTab from "@/features/settings/IntegrationsTab";

/**
 * Tabbed global settings modal.
 *
 *   - **Appearance** — theme, UI/mono fonts, font size.
 *   - **Prompts** — reusable prompt templates the chat input can
 *     insert via the `/` picker. Stored on the BE inside the
 *     settings JSON file.
 *
 * Subsequent tabs (Agents, Keybindings, ...) plug in by adding a
 * `Tab` entry below.
 */

type TabId = "appearance" | "prompts" | "providers" | "agents" | "backups" | "integrations";
const TABS: { id: TabId; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "agents", label: "Agents" },
  { id: "prompts", label: "Prompts" },
  { id: "providers", label: "Providers" },
  { id: "backups", label: "Backups" },
  { id: "integrations", label: "Integrations" },
];

/**
 * Settings in a centred dialog. Below the `md` breakpoint the dialog
 * goes full-bleed so a phone isn't reading six tabs of forms through a
 * letterbox.
 */
export default function SettingsModal() {
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") setSettingsOpen(false);
  }
  onMount(() => document.addEventListener("keydown", onKey));
  onCleanup(() => document.removeEventListener("keydown", onKey));

  return (
    <Show when={settingsOpen()}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center md:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-testid="settings-modal"
      >
        <div class="absolute inset-0 bg-black/60" onClick={() => setSettingsOpen(false)} />
        <div class="relative flex h-full w-full flex-col overflow-hidden border-border bg-bg-1 shadow-2xl md:h-[min(80vh,800px)] md:max-w-2xl md:rounded-xl md:border">
          <header class="flex shrink-0 items-center justify-between border-b border-border px-5 py-3 pt-[max(env(safe-area-inset-top),0.75rem)] md:pt-3">
            <h2 class="text-[15px] font-semibold tracking-tight">Settings</h2>
            <button
              class="ag-btn ag-btn-ghost ag-btn-icon"
              onClick={() => setSettingsOpen(false)}
              aria-label="Close"
              data-testid="settings-close"
            >
              <XIcon />
            </button>
          </header>
          <SettingsContent showDone />
        </div>
      </div>
    </Show>
  );
}

/**
 * The tabs and their bodies, with no surrounding chrome.
 *
 * Shared so the mobile shell can render settings as a full-height tab
 * rather than a modal-inside-a-tab, without a second copy of six tabs
 * of forms. `showDone` is the only difference: a dialog needs a way to
 * dismiss itself, a tab does not.
 */
/**
 * True while the settings tabs are actually on screen — inside the
 * dialog on desktop, or as a tab on mobile. The tab bodies key their
 * data loads and form resets off this rather than `settingsOpen()`,
 * which is only ever true for the dialog.
 */
const [settingsVisible, setSettingsVisible] = createSignal(false);

export function SettingsContent(props: { showDone?: boolean }) {
  const [tab, setTab] = createSignal<TabId>("appearance");
  onMount(() => setSettingsVisible(true));
  onCleanup(() => setSettingsVisible(false));
  // Signed-in identity (only meaningful when BE auth is enabled).
  // Probed on mount so the footer can show who you are + Sign out.
  const [authMe, setAuthMe] = createSignal<AuthMe | null>(null);
  onMount(() => {
    void api
      .authProbe()
      .then((m) => setAuthMe(m))
      .catch(() => setAuthMe(null));
  });
  async function signOut() {
    try {
      await api.authLogout();
    } finally {
      window.location.href = api.loginUrl();
    }
  }

  return (
    <>
      {/* Tab strip. Six tabs overflow a phone, so it scrolls sideways
          rather than wrapping into a second row. */}
      <nav
        class="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-bg-1 px-4 pt-3"
        data-testid="settings-tabs"
      >
        <For each={TABS}>
          {(t) => (
            <button
              class="ag-btn ag-btn-ghost !py-1.5 !px-3 text-[12.5px] rounded-b-none shrink-0"
              classList={{ "!bg-bg-3 !text-fg": tab() === t.id }}
              onClick={() => setTab(t.id)}
              data-testid={`settings-tab-${t.id}`}
            >
              {t.label}
            </button>
          )}
        </For>
      </nav>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <Show when={tab() === "appearance"}>
          <AppearanceTab />
        </Show>
        <Show when={tab() === "agents"}>
          <AgentsTab />
        </Show>
        <Show when={tab() === "prompts"}>
          <PromptsTab />
        </Show>
        <Show when={tab() === "providers"}>
          <ProvidersTab />
        </Show>
        <Show when={tab() === "backups"}>
          <BackupsTab />
        </Show>
        <Show when={tab() === "integrations"}>
          <IntegrationsTab />
        </Show>
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:pb-3">
        <div class="min-w-0 text-[11px] text-fg-subtle">
          <span>AgentGrove v{latestVersion()?.current ?? "—"}</span>
          <Show when={latestVersion()?.update_available}>
            <span class="ml-2 text-accent">
              <a
                href={latestVersion()?.html_url ?? undefined}
                target="_blank"
                rel="noreferrer"
                class="hover:underline"
              >
                v{latestVersion()?.latest} available →
              </a>
            </span>
          </Show>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <Show when={authMe()?.auth_enabled && authMe()?.authenticated}>
            <span
              class="max-w-[120px] truncate text-[11px] text-fg-subtle"
              data-testid="settings-signed-in"
            >
              {authMe()?.email}
            </span>
            <button
              class="ag-btn ag-btn-ghost ag-btn-sm"
              onClick={() => void signOut()}
              data-testid="settings-signout"
            >
              Sign out
            </button>
          </Show>
          <Show when={props.showDone}>
            <button
              class="ag-btn ag-btn-primary"
              onClick={() => setSettingsOpen(false)}
              data-testid="settings-done"
            >
              Done
            </button>
          </Show>
        </div>
      </footer>
    </>
  );
}

function AppearanceTab() {
  const [theme, setTheme] = createSignal(state.themeId);
  const [uiFont, setUiFont] = createSignal(state.settings.ui_font ?? FONT_FAMILY_PRESETS[0]!.value);
  const [monoFont, setMonoFont] = createSignal(
    state.settings.mono_font ?? MONO_FAMILY_PRESETS[0]!.value,
  );
  const [size, setSize] = createSignal(state.settings.font_size ?? 15);
  const [showThemeForm, setShowThemeForm] = createSignal(false);
  const [editingTheme, setEditingTheme] = createSignal<Theme | null>(null);

  createEffect(() => {
    if (settingsVisible()) {
      setTheme(state.themeId);
      setUiFont(state.settings.ui_font ?? FONT_FAMILY_PRESETS[0]!.value);
      setMonoFont(state.settings.mono_font ?? MONO_FAMILY_PRESETS[0]!.value);
      setSize(state.settings.font_size ?? 15);
      setShowThemeForm(false);
      setEditingTheme(null);
    }
  });

  async function onTheme(v: string) {
    setTheme(v);
    await saveSettings({ theme: v });
  }
  async function onUiFont(v: string) {
    setUiFont(v);
    await saveSettings({ ui_font: v });
  }
  async function onMonoFont(v: string) {
    setMonoFont(v);
    await saveSettings({ mono_font: v });
  }
  async function onSize(v: number) {
    setSize(v);
    await saveSettings({ font_size: v });
  }

  async function reset() {
    await saveSettings({
      theme: "dark-default",
      ui_font: DEFAULT_UI_FONT,
      mono_font: DEFAULT_MONO_FONT,
      font_size: 15,
    });
    setTheme("dark-default");
    setUiFont(DEFAULT_UI_FONT);
    setMonoFont(DEFAULT_MONO_FONT);
    setSize(15);
  }

  const customThemes = createMemo(() => state.themes.filter((t) => t.custom));

  async function saveCustomTheme(t: Theme) {
    const saved = await api.saveTheme(t);
    const without = state.themes.filter((x) => x.id !== saved.id);
    setState("themes", [...without, saved]);
    const custom = state.settings.custom_themes?.filter((x) => x.id !== saved.id) ?? [];
    setState("settings", "custom_themes", [...custom, saved]);
    setShowThemeForm(false);
    setEditingTheme(null);
    if (state.themeId === saved.id) applyTheme(saved.id);
    else await onTheme(saved.id);
  }

  async function deleteCustomTheme(id: string) {
    await api.deleteTheme(id);
    setState(
      "themes",
      state.themes.filter((x) => x.id !== id),
    );
    setState(
      "settings",
      "custom_themes",
      (state.settings.custom_themes ?? []).filter((x) => x.id !== id),
    );
    if (state.themeId === id) await onTheme("dark-default");
  }

  return (
    <div class="space-y-5">
      <Row label="Theme" hint="Color palette for the app shell.">
        <Select
          value={theme()}
          onChange={(v) => onTheme(v)}
          ariaLabel="Theme"
          testId="settings-theme"
          options={state.themes.map((t) => ({ value: t.id, label: t.name }))}
        />
      </Row>

      <Show when={customThemes().length > 0}>
        <div class="space-y-2">
          <For each={customThemes()}>
            {(t) => (
              <div
                class="flex items-center gap-3 px-2 py-1.5 rounded border border-border bg-bg-2"
                data-testid="custom-theme-row"
              >
                <span
                  class="w-5 h-5 rounded border border-border"
                  style={{
                    "background-color": t.colors.bg,
                    "border-color": t.colors.accent,
                  }}
                />
                <span class="flex-1 text-[13px]">{t.name}</span>
                <span class="text-[11px] text-fg-subtle uppercase">{t.kind}</span>
                <button
                  type="button"
                  class="ag-btn ag-btn-ghost ag-btn-xs"
                  onClick={() => {
                    setEditingTheme(t);
                    setShowThemeForm(true);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  class="ag-btn ag-btn-ghost ag-btn-xs text-danger"
                  onClick={() => void deleteCustomTheme(t.id)}
                  data-testid={`delete-custom-theme-${t.id}`}
                >
                  Delete
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={!showThemeForm()}>
        <button
          type="button"
          class="ag-btn ag-btn-secondary ag-btn-sm"
          onClick={() => {
            setEditingTheme(null);
            setShowThemeForm(true);
          }}
          data-testid="add-custom-theme"
        >
          Add custom theme
        </button>
      </Show>

      <Show when={showThemeForm()}>
        <CustomThemeForm
          initial={editingTheme()}
          onSave={(t) => void saveCustomTheme(t)}
          onCancel={() => {
            setShowThemeForm(false);
            setEditingTheme(null);
          }}
        />
      </Show>

      <Row label="UI font" hint="Used for menus, labels, dialogs.">
        <Select
          value={uiFont()}
          onChange={(v) => onUiFont(v)}
          ariaLabel="UI font"
          testId="settings-ui-font"
          options={FONT_FAMILY_PRESETS.map((o) => ({ value: o.value, label: o.label }))}
        />
      </Row>

      <Row label="Code font" hint="Used in editor, diff, and terminal.">
        <Select
          value={monoFont()}
          onChange={(v) => onMonoFont(v)}
          ariaLabel="Code font"
          testId="settings-mono-font"
          options={MONO_FAMILY_PRESETS.map((o) => ({ value: o.value, label: o.label }))}
        />
      </Row>

      <Row label="Font size" hint="Base size. Everything scales proportionally.">
        <Slider
          min={10}
          max={24}
          step={1}
          value={size()}
          onChange={(v) => onSize(v)}
          ariaLabel="Font size"
          testId="settings-font-size"
        />
      </Row>

      <div class="pt-2">
        <button type="button" class="ag-btn ag-btn-ghost ag-btn-sm text-danger" onClick={reset}>
          Reset appearance
        </button>
      </div>
    </div>
  );
}

function CustomThemeForm(props: {
  initial: Theme | null;
  onSave: (t: Theme) => void;
  onCancel: () => void;
}) {
  const id = () => props.initial?.id ?? makeId();
  const [name, setName] = createSignal(props.initial?.name ?? "My theme");
  const [kind, setKind] = createSignal<"light" | "dark">(props.initial?.kind ?? "dark");
  const [bg, setBg] = createSignal(props.initial?.colors.bg ?? "#0e1014");
  const [fg, setFg] = createSignal(props.initial?.colors.fg ?? "#e8ecf2");
  const [muted, setMuted] = createSignal(props.initial?.colors.muted ?? "#98a2b3");
  const [accent, setAccent] = createSignal(props.initial?.colors.accent ?? "#7c5cff");

  function submit(e: Event) {
    e.preventDefault();
    props.onSave({
      id: id(),
      name: name().trim() || "Custom theme",
      kind: kind(),
      custom: true,
      colors: { bg: bg(), fg: fg(), muted: muted(), accent: accent() },
    });
  }

  return (
    <form
      onSubmit={submit}
      class="p-3 rounded border border-border bg-bg-2 space-y-3"
      data-testid="custom-theme-form"
    >
      <div class="flex items-center gap-3">
        <label class="flex-1 text-[13px]">
          <span class="text-fg-muted block mb-1">Name</span>
          <input
            type="text"
            class="ag-input"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            data-testid="custom-theme-name"
            required
          />
        </label>
        <label class="text-[13px]">
          <span class="text-fg-muted block mb-1">Kind</span>
          <Select
            value={kind()}
            onChange={(v) => setKind(v as "light" | "dark")}
            ariaLabel="Theme kind"
            testId="custom-theme-kind"
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
            ]}
          />
        </label>
      </div>
      <div class="flex flex-wrap items-center gap-4">
        <ColorInput label="Background" value={bg()} onChange={setBg} testId="custom-theme-bg" />
        <ColorInput label="Foreground" value={fg()} onChange={setFg} testId="custom-theme-fg" />
        <ColorInput label="Muted" value={muted()} onChange={setMuted} testId="custom-theme-muted" />
        <ColorInput
          label="Accent"
          value={accent()}
          onChange={setAccent}
          testId="custom-theme-accent"
        />
      </div>
      <div class="flex items-center gap-2 pt-1">
        <button
          type="submit"
          class="ag-btn ag-btn-primary ag-btn-sm"
          data-testid="custom-theme-save"
        >
          {props.initial ? "Update theme" : "Save theme"}
        </button>
        <button type="button" class="ag-btn ag-btn-ghost ag-btn-sm" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ColorInput(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  testId?: string;
}) {
  return (
    <label class="flex items-center gap-2 text-[13px]">
      <input
        type="color"
        class="w-8 h-8 rounded border border-border bg-transparent cursor-pointer"
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value)}
        data-testid={props.testId}
      />
      <span class="text-fg-muted">{props.label}</span>
    </label>
  );
}

function makeId() {
  return "ct-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** Agent behaviour controls. Currently just the global auto-approve
 *  toggle, which decides whether every agent spawn passes
 *  `--dangerously-skip-permissions` to the underlying CLI so tool
 *  calls don't stall on a TTY-only permission prompt. Per-chat
 *  overrides live in `ChatSettingsDialog`. */
function AgentsTab() {
  // The BE treats `undefined` as `true` (shipping default ON) so
  // the UI mirrors that: an unset value renders as `checked`.
  const enabled = () => state.settings.auto_approve_tools !== false;

  async function set(v: boolean) {
    await saveSettings({ auto_approve_tools: v });
  }

  return (
    <div class="space-y-5" data-testid="settings-agents-tab">
      <section>
        <header class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="text-[13.5px] font-semibold tracking-tight">Auto-approve agent tools</h3>
            <p class="text-[12px] text-fg-muted mt-1 max-w-prose">
              Pass <code class="font-mono">--dangerously-skip-permissions</code> to the agent CLI
              (Claude, opencode) so every Bash, Edit, Write, and other tool invocation runs without
              an interactive confirm. AgentGrove can't forward those prompts because the CLI expects
              a TTY — leaving this off makes the agent stall forever on its first tool call.
            </p>
            <p class="text-[11.5px] text-warning mt-2 max-w-prose">
              Only turn this off if you're running a chat against source you trust the agent to
              modify destructively. You can also flip it per-chat from the chat's settings icon.
            </p>
          </div>
          <label
            class="inline-flex items-center gap-2 cursor-pointer select-none shrink-0"
            data-testid="agents-auto-approve-toggle"
          >
            <span class="text-[12px] text-fg-muted">{enabled() ? "On" : "Off"}</span>
            <span
              class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors"
              classList={{
                "bg-accent": enabled(),
                "bg-bg-3": !enabled(),
              }}
            >
              <input
                type="checkbox"
                class="sr-only"
                checked={enabled()}
                onChange={(e) => void set(e.currentTarget.checked)}
                data-testid="agents-auto-approve-input"
              />
              <span
                class="inline-block h-3 w-3 rounded-full bg-white shadow transition-transform"
                classList={{
                  "translate-x-5": enabled(),
                  "translate-x-1": !enabled(),
                }}
              />
            </span>
          </label>
        </header>
      </section>
    </div>
  );
}

/** List of database snapshots with click-to-restore. Shows size + age +
 *  user has triggered from this tab. Restore is intentionally NOT a
 *  click-to-restore action because SQLite WAL is in flight while
 *  the server runs and overwriting live files would corrupt both
 *  ends; instead we surface the exact shell command the operator
 *  runs after stopping the BE. */
function BackupsTab() {
  type Backup = {
    name: string;
    size_bytes: number;
    created_at_secs: number;
    tag?: string | null;
  };
  const [backups, setBackups] = createSignal<Backup[]>([]);
  const [stateDir, setStateDir] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal<string | null>(null);
  const [restoreInfo, setRestoreInfo] = createSignal<{
    snapshot: string;
    shell_command: string;
    note: string;
  } | null>(null);

  async function refresh() {
    setErr(null);
    try {
      const res = await api.listBackups();
      setBackups(res.backups);
      setStateDir(res.state_dir);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function takeNow() {
    setBusy(true);
    setErr(null);
    try {
      await api.createBackup();
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function showRestore(name: string) {
    setBusy(true);
    setErr(null);
    try {
      const info = await api.restoreBackup(name);
      setRestoreInfo({
        snapshot: info.snapshot,
        shell_command: info.shell_command,
        note: info.note,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function fmtSize(bytes: number): string {
    if (bytes >= 1 << 30) return `${(bytes / (1 << 30)).toFixed(1)} GB`;
    if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`;
    if (bytes >= 1 << 10) return `${(bytes / (1 << 10)).toFixed(0)} KB`;
    return `${bytes} B`;
  }

  function fmtAge(secs: number): string {
    const ago = Math.max(0, Math.floor(Date.now() / 1000 - secs));
    if (ago < 60) return `${ago}s ago`;
    if (ago < 3600) return `${Math.floor(ago / 60)}m ago`;
    if (ago < 86400) return `${Math.floor(ago / 3600)}h ago`;
    return `${Math.floor(ago / 86400)}d ago`;
  }

  createEffect(() => {
    if (!settingsVisible()) return;
    void refresh();
  });

  return (
    <div class="space-y-4" data-testid="settings-backups-tab">
      <section class="space-y-2">
        <header class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="text-[13.5px] font-semibold tracking-tight">Database snapshots</h3>
            <p class="text-[12px] text-fg-muted mt-1 max-w-prose">
              The server takes a snapshot on every startup AND before every migration. Restore is
              performed by the <code class="font-mono">just restore-db &lt;name&gt;</code> CLI
              command after stopping the server — we never touch live DB files from a running
              process. See{" "}
              <a
                class="text-accent hover:underline"
                href="https://github.com/anomalyco/agentgrove/blob/main/docs/operations/data-safety.md"
                target="_blank"
                rel="noreferrer"
              >
                docs/operations/data-safety.md
              </a>
              .
            </p>
          </div>
          <button
            type="button"
            class="ag-btn ag-btn-ghost ag-btn-sm shrink-0"
            onClick={() => void takeNow()}
            disabled={busy()}
            data-testid="backups-take-now"
          >
            {busy() ? "…" : "📸 Snapshot now"}
          </button>
        </header>
        <Show when={stateDir()}>
          <p class="text-[11px] text-fg-subtle font-mono break-all">{stateDir()}/backups/</p>
        </Show>
        <Show when={err()}>
          <p class="text-[12px] text-danger" data-testid="backups-error">
            {err()}
          </p>
        </Show>
      </section>

      <ul
        class="border border-border rounded-lg overflow-hidden divide-y divide-border"
        data-testid="backups-list"
      >
        <Show
          when={backups().length > 0}
          fallback={
            <li class="px-3 py-6 text-center text-[12.5px] text-fg-subtle">
              No snapshots yet. Take one with the button above.
            </li>
          }
        >
          <For each={backups()}>
            {(b) => (
              <li
                class="flex items-center gap-3 px-3 py-2 hover:bg-bg-2"
                data-testid={`backup-row-${b.name}`}
              >
                <div class="flex-1 min-w-0">
                  <div class="font-mono text-[12.5px] truncate">{b.name}</div>
                  <div class="text-[11px] text-fg-subtle">
                    {fmtSize(b.size_bytes)} · {fmtAge(b.created_at_secs)}
                    <Show when={b.tag}>
                      {" · "}
                      <span class="ag-chip text-[10px]">{b.tag}</span>
                    </Show>
                  </div>
                </div>
                <button
                  type="button"
                  class="ag-btn ag-btn-ghost ag-btn-sm shrink-0"
                  onClick={() => void showRestore(b.name)}
                  disabled={busy()}
                  data-testid={`backup-restore-${b.name}`}
                  title="Show restore instructions"
                >
                  ↩ Restore
                </button>
              </li>
            )}
          </For>
        </Show>
      </ul>

      <Show when={restoreInfo()}>
        <div
          class="rounded-lg border border-accent bg-accent-soft p-3 space-y-2"
          data-testid="backups-restore-instructions"
        >
          <h4 class="text-[12.5px] font-semibold">Restore {restoreInfo()!.snapshot}</h4>
          <p class="text-[12px] text-fg-muted max-w-prose">{restoreInfo()!.note}</p>
          <pre class="font-mono text-[11.5px] bg-bg-1 border border-border rounded px-2 py-1.5 overflow-x-auto whitespace-pre">
            {restoreInfo()!.shell_command}
          </pre>
          <button
            type="button"
            class="ag-btn ag-btn-ghost ag-btn-sm"
            onClick={() => setRestoreInfo(null)}
          >
            Dismiss
          </button>
        </div>
      </Show>
    </div>
  );
}

function PromptsTab() {
  /** Working copy keyed by id so reordering / per-row edits don't
   *  fight with the array's React-style identity tracking. We persist
   *  on every commit (blur / explicit Save). */
  const [drafts, setDrafts] = createSignal<PromptTemplate[]>(state.settings.prompts ?? []);

  // Re-pull from store whenever the tabs become visible again.
  createEffect(() => {
    if (settingsVisible()) setDrafts(state.settings.prompts ?? []);
  });

  async function persist(next: PromptTemplate[]) {
    setDrafts(next);
    await saveSettings({ prompts: next });
  }

  async function addPrompt() {
    const next: PromptTemplate = {
      id: `pt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: "New prompt",
      body: "",
    };
    await persist([...drafts(), next]);
  }

  async function updatePrompt(id: string, patch: Partial<PromptTemplate>) {
    const next = drafts().map((p) => (p.id === id ? { ...p, ...patch } : p));
    await persist(next);
  }

  async function deletePrompt(id: string) {
    await persist(drafts().filter((p) => p.id !== id));
  }

  async function move(id: string, dir: -1 | 1) {
    const arr = drafts();
    const idx = arr.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= arr.length) return;
    const next = [...arr];
    const [item] = next.splice(idx, 1);
    next.splice(newIdx, 0, item!);
    await persist(next);
  }

  return (
    <div class="space-y-4" data-testid="settings-prompts">
      <p class="text-[12.5px] text-fg-muted">
        Reusable prompt templates. Pick one from the chat input's <code class="font-mono">/</code>{" "}
        menu to insert its body at the cursor.
      </p>

      <Show
        when={drafts().length > 0}
        fallback={
          <p class="text-[12.5px] text-fg-subtle italic" data-testid="settings-prompts-empty">
            No saved prompts yet. Click <strong>Add prompt</strong> to create one.
          </p>
        }
      >
        <ul class="space-y-3">
          <For each={drafts()}>
            {(p, i) => (
              <li
                class="rounded-lg border border-border bg-bg-2 p-3 space-y-2"
                data-testid={`prompt-row-${p.id}`}
              >
                <div class="flex items-center gap-2">
                  <input
                    class="ag-input flex-1"
                    value={p.name}
                    placeholder="Prompt name"
                    onInput={(e) =>
                      setDrafts(
                        produce((d) => {
                          const t = d.find((x) => x.id === p.id);
                          if (t) t.name = e.currentTarget.value;
                        }),
                      )
                    }
                    onBlur={(e) =>
                      void updatePrompt(p.id, {
                        name: e.currentTarget.value,
                      })
                    }
                    data-testid={`prompt-name-${p.id}`}
                  />
                  <button
                    class="ag-btn ag-btn-ghost ag-btn-sm"
                    onClick={() => void move(p.id, -1)}
                    disabled={i() === 0}
                    title="Move up"
                    aria-label="Move up"
                  >
                    ↑
                  </button>
                  <button
                    class="ag-btn ag-btn-ghost ag-btn-sm"
                    onClick={() => void move(p.id, 1)}
                    disabled={i() === drafts().length - 1}
                    title="Move down"
                    aria-label="Move down"
                  >
                    ↓
                  </button>
                  <button
                    class="ag-btn ag-btn-ghost ag-btn-sm text-danger"
                    onClick={() => void deletePrompt(p.id)}
                    title="Delete prompt"
                    aria-label={`Delete prompt ${p.name}`}
                    data-testid={`prompt-delete-${p.id}`}
                  >
                    ✕
                  </button>
                </div>
                <textarea
                  class="ag-input resize-y min-h-[12em]"
                  rows="6"
                  value={p.body}
                  placeholder="Prompt body"
                  onInput={(e) =>
                    setDrafts(
                      produce((d) => {
                        const t = d.find((x) => x.id === p.id);
                        if (t) t.body = e.currentTarget.value;
                      }),
                    )
                  }
                  onBlur={(e) =>
                    void updatePrompt(p.id, {
                      body: e.currentTarget.value,
                    })
                  }
                  data-testid={`prompt-body-${p.id}`}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>

      <button
        class="ag-btn ag-btn-primary"
        onClick={() => void addPrompt()}
        data-testid="settings-prompts-add"
      >
        + Add prompt
      </button>
    </div>
  );
}

/**
 * Providers tab — per-provider config for HTTP-API providers.
 *
 * Today only 9router uses this surface. The form lets the user
 * paste a base URL + (optionally) an API key + a default model;
 * the key is sent to the BE which encrypts at rest. The key is
 * never echoed back, so the form starts with the key field empty
 * even when one is already stored — `has_api_key` shows whether
 * one is present.
 *
 * When more HTTP-API providers land (OpenAI direct, Anthropic
 * direct, etc.) duplicate the `ProviderForm` block for each id —
 * the wire shape is identical.
 */
/** Module-scoped cache of the most-recently-loaded provider list.
 *  Survives the lifetime of the page (not localStorage) so reopening
 *  the Settings dialog hydrates instantly with the previously-loaded
 *  data instead of flashing a loading state. The fresh BE response
 *  always overwrites — we never stale-serve once a new fetch lands. */
let cachedProviders: ProviderDescriptor[] = [];

/** Hint we use to predict the tab's rendered height BEFORE the BE
 *  responds, so the dialog body doesn't grow / shrink as cards
 *  appear. Even on the very first open we know how many providers
 *  the build ships with (built-ins registered in the BE registry +
 *  one HTTP-config-only entry for 9router). Adjust if you add or
 *  remove built-in providers in `providers::ProviderRegistry`. */
const EXPECTED_PROVIDER_COUNT = 2;

function ProvidersTab() {
  // Seed from the module cache so reopen is instant. If the cache
  // is empty (first-ever open this page-load) we still render
  // placeholder cards sized like real ones, so the dialog height
  // doesn't shift when the network response lands.
  const [providers, setProviders] = createSignal<ProviderDescriptor[]>(cachedProviders);
  const [loading, setLoading] = createSignal(cachedProviders.length === 0);

  const [defaultProvider, setDefaultProvider] = createSignal(state.settings.default_provider || "");
  const [defaultModel, setDefaultModel] = createSignal(state.settings.default_model || "");

  const providerOptions = createMemo(() => {
    const list = state.providers.filter((p) => p.id !== "fake");
    const sorted = [...list].sort((a, b) => Number(b.available) - Number(a.available));
    return sorted.map((p) => ({ value: p.id, label: p.label }));
  });

  const modelOptions = createMemo(() => {
    const pid = defaultProvider();
    if (!pid) return [];
    const p = state.providers.find((p) => p.id === pid);
    if (!p) return [];
    return buildModelOptions(p.models, p.model_labels);
  });

  async function onDefaultProvider(v: string) {
    setDefaultProvider(v);
    const p = state.providers.find((p) => p.id === v);
    let nextModel = "";
    if (p) {
      nextModel = p.default_model;
      setDefaultModel(nextModel);
    } else {
      setDefaultModel("");
    }
    await saveSettings({ default_provider: v, default_model: nextModel });
  }

  async function onDefaultModel(v: string) {
    setDefaultModel(v);
    await saveSettings({ default_model: v });
  }

  onMount(() => {
    void (async () => {
      try {
        // FakeProvider is a BE-only test surface; filter it out
        // so it never lands in the Settings -> Providers list.
        const list = (await api.listProviders()).filter((p) => p.id !== "fake");
        cachedProviders = list;
        setProviders(list);
      } catch {
        // Keep whatever we had cached; surfacing the error inline
        // would be worse than serving the stale view.
      } finally {
        setLoading(false);
      }
    })();
  });

  return (
    <div class="space-y-6" data-testid="settings-providers-tab">
      <section class="space-y-3 pb-4 border-b border-border">
        <h3 class="text-[13.5px] font-semibold tracking-tight">Default selection</h3>
        <p class="text-[12px] text-fg-muted">
          These are auto-selected when creating a new chat. They don't affect existing chats.
        </p>
        <Row label="Default Provider">
          <Select
            value={defaultProvider()}
            onChange={(v) => onDefaultProvider(v)}
            ariaLabel="Default Provider"
            testId="settings-default-provider"
            options={providerOptions()}
          />
        </Row>
        <Row label="Default Model">
          <Select
            value={defaultModel()}
            onChange={(v) => onDefaultModel(v)}
            ariaLabel="Default Model"
            testId="settings-default-model"
            options={modelOptions()}
          />
        </Row>
      </section>

      <Show
        when={providers().length > 0}
        fallback={
          // First-ever open: nothing cached yet. Render skeleton
          // cards the same height as the real ones so the dialog
          // body claims its final size up-front.
          <For each={Array(EXPECTED_PROVIDER_COUNT).fill(0)}>{() => <ProviderSkeleton />}</For>
        }
      >
        <For each={providers()}>
          {(p) => (
            <ProviderCard
              provider={p}
              onRefreshed={(fresh) => {
                // Splice the updated descriptor into the cached
                // list + the local signal so the new model count
                // shows immediately without refetching the whole
                // list.
                const next = providers().map((x) => (x.id === fresh.id ? fresh : x));
                cachedProviders = next;
                setProviders(next);
              }}
            />
          )}
        </For>
      </Show>
      {/* Loading hint stays out-of-flow so it doesn't add height.
          Once `setLoading(false)` fires it disappears entirely. */}
      <Show when={loading() && providers().length > 0}>
        <p class="text-[11px] text-fg-subtle italic">Refreshing…</p>
      </Show>
    </div>
  );
}

/** Placeholder card sized to match `ProviderCard`. Used for the
 *  very first open before the BE responds — keeps the dialog
 *  height stable so it doesn't jump when the real cards arrive. */
function ProviderSkeleton() {
  return (
    <section
      class="rounded-lg border border-border bg-bg-2 p-4 space-y-2 opacity-50"
      aria-hidden="true"
    >
      <div class="h-[20px] w-32 rounded bg-bg-3" />
      <div class="h-[14px] w-3/4 rounded bg-bg-3" />
      <div class="h-[14px] w-1/2 rounded bg-bg-3" />
    </section>
  );
}

/** Inline Lucide-style `refresh-cw` glyph. Em-sized so it tracks
 *  the UI font scale. Used by `RefreshButton`. */
function RefreshIcon(props: { spinning?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      width="1em"
      height="1em"
      aria-hidden="true"
      classList={{ "ag-spin": Boolean(props.spinning) }}
    >
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

/** Small icon button that drops the BE model cache for `providerId`
 *  and forwards the freshly-detected descriptor to `onRefreshed`.
 *  Shared between `ProviderCard`, `CliProviderCard`, and the
 *  new-chat dialog's model picker. */
function RefreshButton(props: {
  providerId: string;
  onRefreshed: (fresh: ProviderDescriptor) => void;
}) {
  const [busy, setBusy] = createSignal(false);
  async function run() {
    if (busy()) return;
    setBusy(true);
    try {
      const fresh = await api.refreshProvider(props.providerId);
      props.onRefreshed(fresh);
    } catch {
      // Surfacing errors here would steal attention; the descriptor
      // itself communicates availability. Silent retry is fine.
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      class="ag-btn ag-btn-ghost ag-btn-sm inline-flex items-center justify-center"
      onClick={() => void run()}
      disabled={busy()}
      title="Refresh model list"
      aria-label={`Refresh ${props.providerId} models`}
      data-testid={`provider-${props.providerId}-refresh`}
    >
      <RefreshIcon spinning={busy()} />
    </button>
  );
}

/** Per-provider settings card. Routes to the right body
 *  (`CliProviderCard` or `HttpProviderCard`) based on the
 *  provider's id. New HTTP-API providers slot in by extending the
 *  `HTTP_PROVIDERS` map below; new CLI providers just need an
 *  entry on `GET /api/providers` to appear here automatically. */
function ProviderCard(props: {
  provider: ProviderDescriptor;
  onRefreshed: (fresh: ProviderDescriptor) => void;
}) {
  const cfg = HTTP_PROVIDERS[props.provider.id];
  return (
    <Show
      when={cfg}
      fallback={<CliProviderCard provider={props.provider} onRefreshed={props.onRefreshed} />}
    >
      <ProviderForm
        providerId={props.provider.id}
        label={props.provider.label}
        installHint={cfg!.installHint}
        defaultBaseUrl={cfg!.defaultBaseUrl}
        modelsCount={props.provider.models.length}
        onRefreshed={props.onRefreshed}
      />
    </Show>
  );
}

/** HTTP-API providers we know how to talk to. Keyed by provider id
 *  so the routing in `ProviderCard` is a single dictionary
 *  lookup. */
const HTTP_PROVIDERS: Record<string, { installHint: string; defaultBaseUrl: string }> = {
  // No HTTP-API providers shipping today. Re-add entries here when
  // we wire a new OpenAI-compat aggregator. The infrastructure
  // (provider_secrets table, encrypted keyring, ProviderForm) is
  // still in place; just remove the dictionary entry to hide a
  // provider's HTTP form.
};

/** Read-only card for CLI subprocess providers (Claude, future
 *  opencode). The user can't configure anything here — auth lives
 *  in the CLI tool itself — but we show the detection status so
 *  it's clear whether the provider is usable. */
function CliProviderCard(props: {
  provider: ProviderDescriptor;
  onRefreshed: (fresh: ProviderDescriptor) => void;
}) {
  const p = () => props.provider;
  return (
    <section
      class="rounded-lg border border-border bg-bg-2 p-4 space-y-2"
      data-testid={`provider-card-${p().id}`}
    >
      <header class="flex items-center justify-between gap-2">
        <h3 class="text-[13.5px] font-semibold">{p().label}</h3>
        <div class="flex items-center gap-1.5">
          <Show
            when={p().available}
            fallback={<span class="ag-chip text-[11px]">not installed</span>}
          >
            <span class="ag-chip ag-chip-accent text-[11px]">
              {p().version ? `v${p().version}` : "available"}
            </span>
            <span
              class="text-[11px] text-fg-subtle"
              data-testid={`provider-${p().id}-models-count`}
            >
              {p().models.length} model{p().models.length === 1 ? "" : "s"}
            </span>
            <RefreshButton providerId={p().id} onRefreshed={props.onRefreshed} />
          </Show>
        </div>
      </header>
      <Show when={p().available && p().path}>
        <p class="text-[11.5px] text-fg-subtle font-mono break-all">{p().path}</p>
      </Show>
      <Show
        when={p().available}
        fallback={
          <p class="text-[12px] text-fg-muted">
            Install the CLI to enable this provider:{" "}
            <a
              href={p().install_hint}
              target="_blank"
              rel="noreferrer"
              class="text-accent hover:underline"
            >
              {p().install_hint}
            </a>
          </p>
        }
      >
        <p class="text-[12px] text-fg-muted">
          Managed by the CLI. Authentication lives wherever the tool is already configured — nothing
          to set up here.
        </p>
      </Show>
    </section>
  );
}

function ProviderForm(props: {
  providerId: string;
  label: string;
  installHint: string;
  defaultBaseUrl: string;
  modelsCount: number;
  onRefreshed: (fresh: ProviderDescriptor) => void;
}) {
  const [baseUrl, setBaseUrl] = createSignal(props.defaultBaseUrl);
  const [apiKey, setApiKey] = createSignal("");
  const [hasKey, setHasKey] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal<string | null>(null);
  const [savedTick, setSavedTick] = createSignal(0);

  // Hydrate from BE on mount. 404 means no config yet — leave the
  // defaults in place so the user just has to paste a key.
  onMount(() => {
    void (async () => {
      try {
        const cfg = await api.getProviderConfig(props.providerId);
        setBaseUrl(cfg.base_url);
        setHasKey(cfg.has_api_key);
      } catch {
        // 404 / network — keep defaults.
      }
    })();
  });

  async function save() {
    if (!baseUrl().trim()) {
      setErr("Base URL is required.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const body: {
        base_url: string;
        api_key?: string;
      } = { base_url: baseUrl().trim() };
      // Only send api_key if the user typed something. Empty +
      // not-touched should leave the existing key untouched. The
      // user clears the key explicitly via the "Forget" button.
      if (apiKey().length > 0) body.api_key = apiKey();
      const cfg = await api.putProviderConfig(props.providerId, body);
      setHasKey(cfg.has_api_key);
      setApiKey(""); // never keep the plaintext in the form
      setSavedTick((t) => t + 1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function forget() {
    setBusy(true);
    setErr(null);
    try {
      await api.putProviderConfig(props.providerId, {
        base_url: baseUrl().trim() || props.defaultBaseUrl,
        api_key: "", // empty = clear
      });
      setHasKey(false);
      setApiKey("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      class="rounded-lg border border-border bg-bg-2 p-4 space-y-3"
      data-testid={`provider-form-${props.providerId}`}
    >
      <header class="flex items-center justify-between gap-2">
        <h3 class="text-[13.5px] font-semibold">{props.label}</h3>
        <div class="flex items-center gap-1.5">
          <Show when={hasKey()} fallback={<span class="ag-chip text-[11px]">no key</span>}>
            <span class="ag-chip ag-chip-accent text-[11px]">configured</span>
          </Show>
          <span
            class="text-[11px] text-fg-subtle"
            data-testid={`provider-${props.providerId}-models-count`}
          >
            {props.modelsCount} model{props.modelsCount === 1 ? "" : "s"}
          </span>
          <RefreshButton providerId={props.providerId} onRefreshed={props.onRefreshed} />
        </div>
      </header>
      <p class="text-[11.5px] text-fg-subtle">{props.installHint}</p>

      <label class="block text-[12px] font-medium text-fg-muted">Base URL</label>
      <input
        class="ag-input font-mono text-[12.5px]"
        placeholder={props.defaultBaseUrl}
        value={baseUrl()}
        onInput={(e) => setBaseUrl(e.currentTarget.value)}
        disabled={busy()}
        data-testid={`provider-${props.providerId}-base-url`}
      />

      <label class="block text-[12px] font-medium text-fg-muted">
        API key <span class="text-fg-subtle font-normal">(optional)</span>
      </label>
      <input
        type="password"
        autocomplete="off"
        class="ag-input font-mono text-[12.5px]"
        placeholder={
          hasKey() ? "•••••••• (leave blank to keep)" : "sk-... (leave empty for free routes only)"
        }
        value={apiKey()}
        onInput={(e) => setApiKey(e.currentTarget.value)}
        disabled={busy()}
        data-testid={`provider-${props.providerId}-api-key`}
      />
      <p class="text-[11px] text-fg-subtle">
        Stored encrypted at rest under{" "}
        <code class="font-mono">&lt;state_dir&gt;/agentgrove.sqlite</code> with a machine-bound key
        at <code class="font-mono">&lt;state_dir&gt;/secrets.key</code>.
      </p>

      <Show when={err()}>
        <p class="text-[12px] text-danger" data-testid={`provider-${props.providerId}-error`}>
          {err()}
        </p>
      </Show>

      <div class="flex items-center gap-2 pt-1">
        <button
          type="button"
          class="ag-btn ag-btn-primary"
          onClick={() => void save()}
          disabled={busy()}
          data-testid={`provider-${props.providerId}-save`}
        >
          {busy() ? "Saving…" : "Save"}
        </button>
        <Show when={hasKey()}>
          <button
            type="button"
            class="ag-btn ag-btn-ghost"
            onClick={() => void forget()}
            disabled={busy()}
            data-testid={`provider-${props.providerId}-forget`}
          >
            Forget key
          </button>
        </Show>
        <Show when={savedTick() > 0}>
          <span class="text-[11.5px] text-accent">Saved.</span>
        </Show>
      </div>
    </section>
  );
}

function Row(props: { label: string; hint?: string; children: import("solid-js").JSX.Element }) {
  return (
    <div>
      <label class="block text-[12.5px] font-medium text-fg mb-1">{props.label}</label>
      {props.hint && <p class="text-[11.5px] text-fg-subtle mb-2">{props.hint}</p>}
      {props.children}
    </div>
  );
}

function XIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      />
    </svg>
  );
}
