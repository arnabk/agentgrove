import { describe, expect, it, vi } from "vitest";
import { render } from "@solidjs/testing-library";

const mocks = vi.hoisted(() => ({ activeChats: vi.fn() }));

vi.mock("@/core/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/api/client")>();
  return { ...actual, api: { ...actual.api, activeChats: mocks.activeChats } };
});

describe("useActiveChatTracking", () => {
  it("does not overlap polls when the previous request is still pending", async () => {
    vi.useFakeTimers();
    const { useActiveChatTracking } = await import("@/core/chat/useActiveChatTracking");
    let finishSecond!: (rows: []) => void;
    mocks.activeChats
      .mockResolvedValueOnce([{ chat_id: "chat-1", project_id: "project-1", worktree_id: null }])
      .mockImplementation(
        () =>
          new Promise<[]>((resolve) => {
            finishSecond = resolve;
          }),
      );
    const view = render(() => {
      useActiveChatTracking({ viewingChatId: () => null, onFinished: () => {} });
      return null;
    });

    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(mocks.activeChats).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(mocks.activeChats).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
      finishSecond?.([]);
      await Promise.resolve();
      vi.useRealTimers();
    }
  });
});
