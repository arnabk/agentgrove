import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@solidjs/testing-library";
import type { Chat } from "@/core/api/client";

const mocks = vi.hoisted(() => ({
  listProjectChats: vi.fn(),
  listChatHistory: vi.fn(),
}));

vi.mock("@/core/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/api/client")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listProjectChats: mocks.listProjectChats,
      listChatHistory: mocks.listChatHistory,
    },
  };
});

function chat(id: string, title: string): Chat {
  return {
    id,
    project_id: "project-1",
    worktree_id: null,
    title,
    provider: "fake",
    model: "echo",
    created_at: "2027-01-01T00:00:00Z",
    prompts: [],
    session_id: null,
  };
}

describe("ChatHistoryDialog", () => {
  it("does not let an older Active response replace Deleted rows", async () => {
    const { default: ChatHistoryDialog } = await import("@/features/chat/ChatHistoryDialog");
    let resolveActive!: (chats: Chat[]) => void;
    mocks.listProjectChats.mockImplementation(
      () =>
        new Promise<Chat[]>((resolve) => {
          resolveActive = resolve;
        }),
    );
    mocks.listChatHistory.mockResolvedValue([chat("deleted-1", "Deleted chat")]);
    const view = render(() => <ChatHistoryDialog projectId="project-1" onClose={() => {}} />);
    await waitFor(() => expect(mocks.listProjectChats).toHaveBeenCalled());

    fireEvent.click(view.getByTestId("chat-deleted-tab"));
    await waitFor(() => expect(view.getByTestId("chat-history-row-deleted-1")).toBeTruthy(), {
      timeout: 1_500,
    });
    resolveActive([chat("active-1", "Active chat")]);
    await Promise.resolve();
    await Promise.resolve();

    expect(view.queryByTestId("chat-history-row-active-1")).toBeNull();
    expect(view.getByTestId("chat-history-restore-deleted-1")).toBeTruthy();
  });
});
