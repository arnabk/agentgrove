import {
  For,
  Show,
  Suspense,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
  onMount,
} from "solid-js";
import CommandPalette from "@/shells/desktop/CommandPalette";
import { DialogHost } from "@/ui/dialog";
import GalaxyMapDialog from "@/shells/desktop/GalaxyMapDialog";
import LeftRail from "@/shells/desktop/LeftRail";
import Logo from "@/ui/Logo";
import MemoryIndicator from "@/shells/desktop/MemoryIndicator";
import RightSidebar from "@/shells/desktop/RightSidebar";
import SettingsModal from "@/features/settings/SettingsModal";
import TabStrip from "@/shells/desktop/TabStrip";
import Welcome from "@/shells/desktop/Welcome";
import { installRouteSync } from "@/core/lib/routeSync";
import { installViewportScrollGuard } from "@/core/lib/viewportScrollGuard";
import { installCrossInstanceSync } from "@/core/lib/crossInstanceSync";
import { declareMemorySource, estimateJsonBytes, recordMemoryUsage } from "@/core/lib/memory";
import { startMemoryMonitor } from "@/core/lib/memMonitor";
import { countVisits, extractVisits } from "@/core/lib/celestial";

declareMemorySource("rail.projects", "Project + worktree state");
import ChatPane from "@/shells/desktop/panes/ChatPane";
// Heavyweight panes are code-split so their deps (xterm, CodeMirror,
// the merge view) stay out of the initial bundle and only download
// when the user actually opens a terminal, editor, or changes view.
const EditorPane = lazy(() => import("@/shells/desktop/panes/EditorPane"));
const TerminalPane = lazy(() => import("@/shells/desktop/panes/TerminalPane"));
const DbEditorPane = lazy(() => import("@/shells/desktop/panes/DbEditorPane"));
const ChangesPanel = lazy(() => import("@/shells/desktop/ChangesPanel"));
import {
  activeTab,
  bootstrap,
  changesScope,
  currentScope,
  currentScopeKey,
  currentWorktreeId,
  findChatTab,
  galaxyHistory,
  galaxyMapOpen,
  isSidebarOpen,
  latestVersion,
  markScopeCompleted,
  clearScopeCompleted,
  requestDriftRefresh,
  routeError,
  scheduleGlobalLayoutWrite,
  selectedChatId,
  setActiveChat,
  goToChat,
  setActiveWork,
  setGalaxyHistory,
  setGalaxyMapOpen,
  setLatestVersion,
  setRouteError,
  setScopeChats,
  setSettingsOpen,
  setTheme,
  state,
  toggleSidebar,
  type UnifiedTab,
} from "@/core/stores/app";
import { api, type Chat } from "@/core/api/client";
import { pushToast } from "@/ui/Toast";
import { playNotificationSound } from "@/core/lib/notificationSound";

export default function App() {
  // Left rail collapse state (persisted to localStorage).
  const [leftRailOpen, setLeftRailOpen] = createSignal(
    localStorage.getItem("ag-left-rail-open") !== "0",
  );
  function toggleLeftRail() {
    const next = !leftRailOpen();
    setLeftRailOpen(next);
    localStorage.setItem("ag-left-rail-open", next ? "1" : "0");
  }

  // All worktree branches across every project, used for the global Galaxy Map.
  const allBranches = createMemo(() =>
    Object.values(state.worktrees)
      .flat()
      .map((w) => w.branch),
  );

  // Persisted galaxy history + current branches = cumulative visited set.
  // Worktree removal won't erase bodies we've already reached.
  const galaxyVisited = createMemo(() => {
    const visited = new Set(galaxyHistory());
    for (const body of extractVisits(allBranches())) {
      visited.add(body.display);
    }
    return visited;
  });

  // Visit counts keyed by celestial display name. Counts reflect how many
  // times a body currently appears across live worktree branches. A body
  // that is only in the persisted history (no longer live) counts as 1 —
  // history was only ever a presence set, so past repeats can't be
  // recovered, but "visited at least once" is still true.
  const galaxyVisitCounts = createMemo(() => {
    const counts = countVisits(allBranches());
    for (const display of galaxyHistory()) {
      if (!counts.has(display)) counts.set(display, 1);
    }
    return counts;
  });

  createEffect(() => {
    if (!state.ready) return;
    const currentVisits = extractVisits(allBranches()).map((b) => b.display);
    const next = new Set(galaxyHistory());
    for (const v of currentVisits) next.add(v);
    if (next.size > galaxyHistory().size) {
      setGalaxyHistory(next);
      scheduleGlobalLayoutWrite();
    }
  });

  // sidebarOpen unused var removed

  onMount(async () => {
    await bootstrap();
    await seedScopeChatTabs();
    void checkReleaseVersion();
  });

  // Viewing a scope clears its "finished chat" attention dot — the user
  // is now looking at it, so there's nothing to return to. Dots on other
  // scopes are persisted and survive a page refresh.
  createEffect(() => {
    const pid = state.selectedProjectId;
    if (!pid) return;
    clearScopeCompleted(pid, currentWorktreeId());
  });

  // Seed chat tabs for the active scope when it has 0 tabs but the BE
  // has chats. Must live in App (not ChatPane) because ChatPane only
  // mounts when a chat tab already exists.
  const seededScopes = new Set<string>();
  async function seedScopeChatTabs() {
    const pid = state.selectedProjectId;
    if (!pid) return;
    const wt = currentWorktreeId();
    const scopeKey = pid + (wt ? "::" + wt : "");
    if (seededScopes.has(scopeKey)) return;
    seededScopes.add(scopeKey);
    const scope = currentScope();
    const chatTabs = scope?.tabs?.filter((t: UnifiedTab) => t.kind === "chat") ?? [];
    if (chatTabs.length > 0) return;
    const key = currentScopeKey();
    if (!key) return;
    try {
      const all = await api.listProjectChats(pid);
      const beChats = all.filter((c: Chat) => (c.worktree_id ?? null) === wt);
      if (beChats.length > 0) {
        // Write to the scope this fetch was for, even if the user has
        // already switched elsewhere.
        setScopeChats(
          beChats.map((c: Chat) => ({ id: c.id, title: c.title })),
          key,
        );
      }
    } catch {
      /* ignore */
    }
  }

  // Notify the user when a newer AgentGrove release is available.
  // The BE caches the GitHub check, so this is cheap to call on every
  // cold boot. We remember the last dismissed version in localStorage
  // so the toast doesn't nag repeatedly.
  async function checkReleaseVersion() {
    try {
      const v = await api.version();
      setLatestVersion(v);
      if (!v.update_available || !v.latest) return;
      const key = `ag-release-dismissed-${v.latest}`;
      if (localStorage.getItem(key) === "1") return;
      pushToast({
        title: `AgentGrove v${v.latest} is available`,
        message: `You're running v${v.current}.`,
        timeoutMs: 60_000,
        level: "info",
        ...(v.html_url
          ? {
              action: {
                label: "Open release",
                onClick: () => {
                  window.open(v.html_url!, "_blank", "noopener,noreferrer");
                },
              },
            }
          : {}),
      });
      localStorage.setItem(key, "1");
    } catch {
      // network/GitHub hiccups shouldn't block startup
    }
  }

  // NOTE: seedScopeChatTabs is called once from onMount (above).
  // Subsequent scope switches are handled by ChatPane's own
  // refreshScopeChats once it mounts (the initial seed creates tabs
  // so ChatPane can mount).

  // Keep ProseMirror's scrollIntoView from dragging the whole document
  // out from under the app chrome. See the guard's own comment.
  onMount(() => installViewportScrollGuard());

  // Memory / resource growth monitor: samples heap + DOM + live WS count
  // on a timer and reports a trend to the client log, so a long-running
  // tab leaves a trail we can read after an "Aw, Snap" crash. Idempotent.
  onMount(() => {
    startMemoryMonitor();
  });

  // Bidirectional sync between the URL and the active workspace state.
  // Installed once on mount so App re-renders don't create duplicate
  // route-sync effects.
  onMount(() => {
    installRouteSync();
  });

  // Cross-browser-instance sync: open one WS to `/ws?topic=sync`
  // and react to project / worktree / chat / scratchpad changes
  // any other connected client makes. This is what lets two
  // different browsers (or two machines) stay in step — same-
  // origin BroadcastChannel covers only same-instance tabs.
  onMount(() => {
    const dispose = installCrossInstanceSync();
    onCleanup(dispose);
  });

  // Poll the set of chats with an in-flight agent turn (server truth)
  // and project it into `activeWork` so the left rail can show a
  // "working" indicator on each busy project/worktree row — even for
  // background chats the user isn't currently viewing. Cheap GET; 3s
  // cadence is responsive enough without being chatty.
  //
  // This same poll also drives the "Response ready" notification.
  // Using server truth here (vs. the FE-local `busyChats` set) is
  // essential: `busyChats` is only maintained for the *mounted*
  // ChatPane, so switching scope/chat unmounts a still-running chat
  // and removes it from the set — which a busy→idle watcher would
  // misread as "finished" and fire a false toast while the agent is
  // still streaming. The BE's active set only drops a chat when its
  // turn genuinely ends, so a finish is a real finish.
  let prevActiveChatIds = new Set<string>();
  // chatId -> owning scope, captured from the active-chats poll so the
  // background-finish toast can navigate to the chat's real scope (it
  // may live in a different project/worktree than the one on screen).
  let activeChatScopes = new Map<string, { projectId: string; worktreeId: string | null }>();
  let firstActivePoll = true;
  onMount(() => {
    let stopped = false;
    const poll = async () => {
      try {
        const rows = await api.activeChats();
        const scopeKeys = new Set<string>();
        const chatIds = new Set<string>();
        const scopes = new Map<string, { projectId: string; worktreeId: string | null }>();
        for (const r of rows) {
          chatIds.add(r.chat_id);
          scopes.set(r.chat_id, {
            projectId: r.project_id,
            worktreeId: r.worktree_id ?? null,
          });
          // Exact scope key: `pid::wid` for a worktree chat, or the bare
          // `pid` for a project-root chat. We deliberately do NOT add a
          // bare `pid` for worktree rows — the parent project folder must
          // only indicate its OWN root activity, not work happening inside
          // a child worktree (each worktree row shows its own dot).
          scopeKeys.add(r.worktree_id ? `${r.project_id}::${r.worktree_id}` : r.project_id);
        }
        setActiveWork(scopeKeys);

        // Fire a notification for any chat that WAS running on the
        // previous poll but isn't anymore — a genuine turn completion.
        // Skip the first poll so chats already idle at load don't toast,
        // and skip the currently-viewed chat (the user can see it).
        if (!firstActivePoll) {
          const active = selectedChatId();
          for (const id of prevActiveChatIds) {
            if (chatIds.has(id)) continue; // still running — not finished
            // A turn just finished in this chat. Refresh that worktree's
            // PR/drift chips right away so a PR opened during the turn
            // appears (and a merge done in it clears) within seconds
            // instead of waiting for the slow drift poll. Done even for
            // the currently-viewed chat — that's the worktree the user is
            // most likely looking at after asking the agent to open a PR.
            const scope = activeChatScopes.get(id);
            if (scope?.worktreeId) requestDriftRefresh(scope.worktreeId);
            // The toast + attention dot are for chats the user ISN'T
            // currently looking at, so skip the active one here.
            if (id === active) continue;
            const tab = findChatTab(id);
            // Scope captured while the chat was still active (this poll's
            // rows no longer include it). Needed so "Go to chat" can
            // switch to the chat's own project/worktree.
            // Light a steady attention dot on the finished chat's scope
            // in the left rail so the user knows where to return, even
            // after the toast auto-dismisses. No-op if it's the focused
            // scope (markScopeCompleted guards that).
            if (scope) markScopeCompleted(scope.projectId, scope.worktreeId);
            playNotificationSound();
            pushToast({
              title: "Response ready",
              message: tab ? `${tab.title} has finished.` : "A background chat has finished.",
              action: {
                label: "→ Go to chat",
                onClick: () => {
                  if (scope) goToChat(scope.projectId, scope.worktreeId, id);
                  else setActiveChat(id);
                },
              },
              timeoutMs: 8000,
            });
          }
        }
        prevActiveChatIds = chatIds;
        activeChatScopes = scopes;
        firstActivePoll = false;
      } catch {
        // Transient failure: leave the last known state in place.
      }
    };
    void poll();
    const t = setInterval(() => {
      if (!stopped) void poll();
    }, 3000);
    onCleanup(() => {
      stopped = true;
      clearInterval(t);
    });
  });

  createEffect(() => {
    if (state.themes.length > 0) {
      const persisted = state.settings.theme ?? localStorage.getItem("ag-theme");
      setTheme(persisted ?? state.themeId);
    }
  });

  // Report the project + worktree registry to the memory accountant.
  // These structures are small (kilobytes), but they're entirely
  // ours and worth attributing.
  createEffect(() => {
    let bytes = 0;
    bytes += estimateJsonBytes(state.projects);
    bytes += estimateJsonBytes(state.worktrees);
    bytes += estimateJsonBytes(state.byScope);
    recordMemoryUsage("rail.projects", bytes);
  });

  // Cmd+P palette state. The palette OWNS its own internal keys
  // (arrows / Enter / Esc); we only handle the open keystroke here
  // so the global binding works regardless of which pane has focus.
  const [paletteOpen, setPaletteOpen] = createSignal(false);

  // Global keybindings:
  //   ⌘/Ctrl + ,  → Settings
  //   ⌘/Ctrl + P  → Cmd+P fuzzy file finder (VSCode-style)
  function onKey(e: KeyboardEvent) {
    if (e.key === "," && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      setSettingsOpen(true);
      return;
    }
    if ((e.key === "p" || e.key === "P") && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
      // Browser's default Cmd+P (Print) is the wrong instinct for a
      // dev tool; we hijack it. Shift+Cmd+P stays available for the
      // browser's standard print + the user can still hit File →
      // Print from the menu bar if they need it.
      e.preventDefault();
      setPaletteOpen(true);
    }
  }
  onMount(() => document.addEventListener("keydown", onKey));
  onCleanup(() => document.removeEventListener("keydown", onKey));

  // Auto-dismiss the navigation error toast after a few seconds.
  createEffect(() => {
    if (!routeError()) return;
    const t = setTimeout(() => setRouteError(null), 4000);
    onCleanup(() => clearTimeout(t));
  });

  return (
    <>
      {/* Transient navigation error toast (e.g. back-button to a
          project/worktree that no longer exists). Auto-dismissable. */}
      <Show when={routeError()}>
        <div
          class="fixed top-3 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-3 px-4 py-2.5 rounded-lg text-white shadow-xl text-[13px] font-medium"
          style={{ "background-color": "#dc2626" }}
          role="alert"
          data-testid="route-error-toast"
        >
          <span>{routeError()}</span>
          <button
            type="button"
            class="opacity-80 hover:opacity-100"
            onClick={() => setRouteError(null)}
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      </Show>
      <Show when={state.ready} fallback={<LoadingScreen />}>
        {/* The root CSS `zoom` (see app.ts) scales 100vh too, so a plain
            h-screen renders taller than the real viewport and pushes
            content (e.g. the chat composer) off-screen. Counter the zoom
            with --ag-zoom-inv so the app shell is exactly one viewport
            tall after scaling. */}
        <div
          class="flex"
          style={{ height: "calc(100dvh * var(--ag-zoom-inv, 1))" }}
          data-testid="app-root"
          data-theme="dark"
        >
          <div class="ag-shell flex-1 flex min-w-0 overflow-hidden">
            <Show when={state.projects.length > 0 && leftRailOpen()} fallback={null}>
              <LeftRail />
            </Show>
            <main class="flex-1 flex flex-col min-w-0 bg-transparent" data-testid="main-area">
              <Show
                when={state.projects.length > 0}
                fallback={
                  <>
                    <header
                      class="h-12 px-4 flex items-center justify-end gap-2 border-b border-border bg-transparent"
                      data-testid="top-bar"
                    >
                      <SettingsButton />
                      <TopBarIndicators />
                    </header>
                    <div class="flex-1 min-h-0 bg-transparent">
                      <Welcome />
                    </div>
                  </>
                }
              >
                {/* Top bar: unified tab strip + settings + indicators */}
                <div class="flex items-center h-12 border-b border-border bg-transparent shrink-0">
                  {/* App icon: only shown when the left rail is hidden, as an
                      anchor to bring it back. The rail toggle itself lives
                      with the other panel toggles on the right. */}
                  <div class="flex items-center shrink-0 ml-1 gap-0.5">
                    <Show when={!leftRailOpen()}>
                      <span class="flex items-center justify-center w-7 h-7" title="AgentGrove">
                        <Logo class="w-5 h-5" />
                      </span>
                    </Show>
                  </div>
                  <div class="flex-1 min-w-0 overflow-hidden">
                    <TabStrip />
                  </div>
                  <div class="flex items-center gap-2 px-3 shrink-0">
                    <button
                      type="button"
                      class="ag-btn ag-btn-ghost ag-btn-icon"
                      onClick={toggleLeftRail}
                      title={leftRailOpen() ? "Hide projects" : "Show projects"}
                      data-testid="left-rail-toggle"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <path d="M9 3v18" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      class="ag-btn ag-btn-ghost ag-btn-icon"
                      onClick={() => setGalaxyMapOpen(true)}
                      title="Galaxy Map"
                      aria-label="Open galaxy map"
                      data-testid="open-galaxy-map"
                    >
                      <GalaxyIcon />
                    </button>
                    <button
                      type="button"
                      class="ag-btn ag-btn-ghost ag-btn-icon"
                      onClick={toggleSidebar}
                      title={isSidebarOpen() ? "Hide sidebar" : "Show sidebar"}
                      data-testid="sidebar-toggle"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" />
                        <path d="M15 3v18" />
                      </svg>
                    </button>
                    <SettingsButton />
                    <TopBarIndicators />
                  </div>
                </div>

                {/* Main content: active tab pane + right sidebar */}
                <div class="flex-1 flex min-h-0">
                  {/* min-h-0 + overflow-hidden keep this column bounded to
                      the row height. Without min-h-0 the absolutely-
                      positioned tab host resolves against a container that
                      grows to its content's natural height, pushing the
                      chat composer below the viewport (no place to type). */}
                  <div class="flex-1 min-w-0 min-h-0 relative overflow-hidden">
                    {/* Render the active tab's content. Each tab type
                        gets its own host div keyed by tab.id so xterm /
                        Tiptap / CodeMirror instances survive tab
                        switches (display:none/block toggle). */}
                    <For each={currentScope()?.tabs ?? []}>
                      {(tab) => (
                        <div
                          class="absolute inset-0"
                          style={{
                            display: tab.id === (activeTab()?.id ?? null) ? "block" : "none",
                          }}
                          data-testid={`tab-host-${tab.id}`}
                        >
                          <Show when={tab.kind === "chat"}>
                            <Show when={tab.id === (activeTab()?.id ?? null)}>
                              <ChatPane />
                            </Show>
                          </Show>
                          <Show when={tab.kind === "terminal"}>
                            <Suspense>
                              <TerminalPane
                                terminalId={tab.id}
                                cwd={tab.kind === "terminal" ? tab.cwd : undefined}
                              />
                            </Suspense>
                          </Show>
                          <Show when={tab.kind === "editor"}>
                            <Suspense>
                              <EditorPane />
                            </Suspense>
                          </Show>
                          <Show when={tab.kind === "db"}>
                            <Suspense>
                              <DbEditorPane />
                            </Suspense>
                          </Show>
                        </div>
                      )}
                    </For>
                    <Show when={(currentScope()?.tabs ?? []).length === 0}>
                      <div class="absolute inset-0 flex items-center justify-center text-[13px] text-fg-subtle px-6 text-center">
                        Use a project row in the left rail to open a chat, terminal, or file.
                      </div>
                    </Show>
                  </div>
                  <RightSidebar />
                </div>
              </Show>
            </main>
          </div>
        </div>
      </Show>
      <SettingsModal />
      <Show when={galaxyMapOpen()}>
        <GalaxyMapDialog
          visited={galaxyVisited}
          counts={galaxyVisitCounts}
          onClose={() => setGalaxyMapOpen(false)}
        />
      </Show>
      <Show when={changesScope()}>
        <Suspense>
          <ChangesPanel />
        </Suspense>
      </Show>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <DialogHost />
    </>
  );
}

function LoadingScreen() {
  return (
    <div
      class="fixed inset-0 flex flex-col items-center justify-center bg-bg gap-6"
      style="z-index: 9999"
    >
      {/* Animated logo */}
      <div class="relative w-24 h-24">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          class="w-full h-full ag-loader-spin"
          aria-hidden="true"
        >
          <path
            d="M12 2 4 7v10l8 5 8-5V7l-8-5Z"
            stroke="var(--ag-accent, #7c5cff)"
            stroke-width="1.2"
            stroke-linejoin="round"
            class="ag-loader-stroke"
          />
          <path
            d="M12 12 4 7m8 5 8-5m-8 5v10"
            stroke="var(--ag-accent, #7c5cff)"
            stroke-width="1.2"
            stroke-linejoin="round"
            opacity="0.4"
          />
        </svg>
      </div>
      <div class="flex flex-col items-center gap-2">
        <span class="text-[18px] font-semibold text-fg tracking-tight">AgentGrove</span>
        <div class="flex items-center gap-2 text-fg-muted text-[13px]">
          <span class="inline-flex gap-1 items-end h-3">
            <span class="w-1 h-1 rounded-full bg-accent ag-bounce" style="animation-delay:0ms" />
            <span class="w-1 h-1 rounded-full bg-accent ag-bounce" style="animation-delay:160ms" />
            <span class="w-1 h-1 rounded-full bg-accent ag-bounce" style="animation-delay:320ms" />
          </span>
          <span class="ag-shimmer not-italic">Starting up…</span>
        </div>
      </div>
    </div>
  );
}

/** Top-right indicators: connection + memory usage. */
function TopBarIndicators() {
  return (
    <div class="flex items-center gap-2 text-[11px] text-fg-subtle" data-testid="top-indicators">
      <MemoryIndicator />
      <span
        class="inline-flex items-center gap-1.5 ag-chip"
        title="Connected to backend"
        data-testid="indicator-connected"
      >
        <span class="w-1.5 h-1.5 rounded-full bg-success" />
        connected
      </span>
    </div>
  );
}

/** Gear icon that opens the Settings modal. */
function SettingsButton() {
  const update = () => latestVersion()?.update_available;
  return (
    <button
      class="ag-btn ag-btn-ghost ag-btn-icon relative"
      onClick={() => setSettingsOpen(true)}
      title="Settings  ⌘,"
      aria-label="Open settings"
      data-testid="open-settings"
    >
      <GearIcon />
      <Show when={update()}>
        <span class="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
      </Show>
    </button>
  );
}

/** Sparkly galaxy glyph for the Galaxy Map button. */
function GalaxyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2a10 10 0 0 1 10 10 10 10 0 0 1-10 10A10 10 0 0 1 2 12 10 10 0 0 1 12 2Z"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
      <path
        d="M12 6c4.97 0 9-1.79 9-4s-4.03-4-9-4-9 1.79-9 4 4.03 4 9 4Z"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
      <path
        d="M12 18c4.97 0 9 1.79 9 4s-4.03 4-9 4-9-1.79-9-4 4.03-4 9-4Z"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </svg>
  );
}

/** Lucide `message-square` — used for the Chat pane tab. */
function GearIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.7" />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linejoin="round"
      />
    </svg>
  );
}
