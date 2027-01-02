import { onCleanup, onMount } from "solid-js";
import { api } from "@/core/api/client";
import {
  markChatCompleted,
  markScopeCompleted,
  requestDriftRefresh,
  setActiveWork,
  setBusyChats,
} from "@/core/stores/app";

export interface ActiveChatScope {
  projectId: string;
  worktreeId: string | null;
}

interface ActiveChatTrackingOptions {
  viewingChatId: () => string | null;
  onFinished: (chatId: string, scope: ActiveChatScope) => void;
}

/** Shared desktop + phone busy/finished tracker. Server truth drives both
 * shells so their blue working dots and green completion dots cannot drift
 * into separate implementations or polling cadences. */
export function useActiveChatTracking(opts: ActiveChatTrackingOptions) {
  let previous = new Set<string>();
  let scopes = new Map<string, ActiveChatScope>();
  let firstPoll = true;
  let polling = false;

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const rows = await api.activeChats();
      const ids = new Set<string>();
      const scopeKeys = new Set<string>();
      const next = new Map<string, ActiveChatScope>();
      for (const row of rows) {
        ids.add(row.chat_id);
        scopeKeys.add(row.worktree_id ? `${row.project_id}::${row.worktree_id}` : row.project_id);
        next.set(row.chat_id, {
          projectId: row.project_id,
          worktreeId: row.worktree_id ?? null,
        });
      }
      setActiveWork(scopeKeys);
      setBusyChats(ids);

      if (!firstPoll) {
        const viewing = opts.viewingChatId();
        for (const id of previous) {
          if (ids.has(id)) continue;
          const scope = scopes.get(id);
          if (scope?.worktreeId) requestDriftRefresh(scope.worktreeId);
          if (id === viewing || !scope) continue;
          markChatCompleted(id);
          markScopeCompleted(scope.projectId, scope.worktreeId);
          opts.onFinished(id, scope);
        }
      }
      previous = ids;
      scopes = next;
      firstPoll = false;
    } catch {
      // Transient failure: retain the last known working/completed state.
    } finally {
      polling = false;
    }
  }

  onMount(() => {
    let stopped = false;
    void poll();
    const handle = setInterval(() => {
      if (!stopped) void poll();
    }, 3_000);
    onCleanup(() => {
      stopped = true;
      clearInterval(handle);
    });
  });
}
