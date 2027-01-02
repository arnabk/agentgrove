import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@solidjs/testing-library";
import { api } from "@/core/api/client";
import {
  busyChats,
  clearChatCompleted,
  clearScopeCompleted,
  isChatCompleted,
  isScopeCompleted,
  isScopeWorking,
  setActiveWork,
  setState,
} from "@/core/stores/app";
import { useBackgroundChatNotifications } from "@/shells/mobile/MobileApp";

describe("mobile active work projection", () => {
  beforeEach(() => {
    setActiveWork(new Set<string>());
    setState("selectedProjectId", null);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setActiveWork(new Set<string>());
    clearScopeCompleted("project-1", null);
    clearScopeCompleted("project-1", "worktree-1");
    clearChatCompleted("chat-root");
    clearChatCompleted("chat-wt");
  });

  it("maps active chats to root and worktree working indicators", async () => {
    vi.spyOn(api, "activeChats").mockResolvedValue([
      { chat_id: "chat-root", project_id: "project-1", worktree_id: null },
      { chat_id: "chat-wt", project_id: "project-1", worktree_id: "worktree-1" },
    ]);

    render(() => {
      useBackgroundChatNotifications();
      return <div />;
    });

    await waitFor(() => {
      expect(isScopeWorking("project-1", null)).toBe(true);
      expect(isScopeWorking("project-1", "worktree-1")).toBe(true);
    });
  });

  it("moves blue working state to green finished state at the shared cadence", async () => {
    vi.useFakeTimers();
    vi.spyOn(api, "activeChats")
      .mockResolvedValueOnce([
        { chat_id: "chat-root", project_id: "project-1", worktree_id: null },
        { chat_id: "chat-wt", project_id: "project-1", worktree_id: "worktree-1" },
      ])
      .mockResolvedValue([]);

    render(() => {
      useBackgroundChatNotifications();
      return <div />;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(isScopeWorking("project-1", null)).toBe(true);
    expect(isScopeWorking("project-1", "worktree-1")).toBe(true);
    expect(busyChats().has("chat-root")).toBe(true);
    expect(busyChats().has("chat-wt")).toBe(true);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(isScopeWorking("project-1", null)).toBe(false);
    expect(isScopeWorking("project-1", "worktree-1")).toBe(false);
    expect(isScopeCompleted("project-1", null)).toBe(true);
    expect(isScopeCompleted("project-1", "worktree-1")).toBe(true);
    expect(isChatCompleted("chat-root")).toBe(true);
    expect(isChatCompleted("chat-wt")).toBe(true);
    expect(busyChats().size).toBe(0);
  });
});
