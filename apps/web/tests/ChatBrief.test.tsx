import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import type { Prompt } from "@/core/api/client";

const prompts: Prompt[] = [
  {
    id: "p1",
    seq: 1,
    content: "Check the Reddit dataset",
    events: [{ type: "token", text: "Initial analysis complete." }],
    touched_paths: [],
    created_at: "2027-01-01T00:00:00Z",
  },
  {
    id: "p2",
    seq: 2,
    content: "Try all useful feature combinations",
    events: [
      {
        type: "token",
        text: "Completed 105,728 tests.\n\nNo robust edge found.",
      },
    ],
    touched_paths: [],
    created_at: "2027-01-01T00:01:00Z",
  },
];

describe("ChatBrief", () => {
  beforeEach(() => localStorage.clear());

  it("shows resume context and jumps to a prior request", async () => {
    const { default: ChatBrief } = await import("@/features/chat/ChatBrief");
    const onJump = vi.fn();
    const view = render(() => (
      <ChatBrief
        chatId="chat-1"
        title="Reddit stock research"
        prompts={prompts}
        liveTokens={{}}
        streaming={false}
        onJump={onJump}
      />
    ));

    expect(view.getByTestId("chat-brief-goal").textContent).toContain("Reddit stock research");
    expect(view.getByTestId("chat-brief-request").textContent).toContain(
      "Try all useful feature combinations",
    );
    expect(view.getByTestId("chat-brief-update").textContent).toContain("No robust edge found.");

    fireEvent.click(view.getByTestId("chat-brief-outline-toggle"));
    fireEvent.click(view.getByTestId("chat-brief-jump-p2"));
    expect(onJump).toHaveBeenCalledWith("p2");
  });

  it("keeps collapse state separate when the chat changes without remounting", async () => {
    const { default: ChatBrief } = await import("@/features/chat/ChatBrief");
    const [chatId, setChatId] = createSignal("chat-1");
    const view = render(() => (
      <ChatBrief
        chatId={chatId()}
        title="Chat"
        prompts={prompts}
        liveTokens={{}}
        streaming={false}
        onJump={() => {}}
      />
    ));

    fireEvent.click(view.getByTestId("chat-brief-toggle"));
    expect(localStorage.getItem("ag-chat-brief:chat-1")).toBe("1");

    setChatId("chat-2");
    await Promise.resolve();
    expect(view.getByTestId("chat-brief-toggle").textContent).toBe("Collapse");
    fireEvent.click(view.getByTestId("chat-brief-toggle"));
    expect(localStorage.getItem("ag-chat-brief:chat-2")).toBe("1");

    setChatId("chat-1");
    await Promise.resolve();
    expect(view.getByTestId("chat-brief-toggle").textContent).toBe("Expand");
  });
});
