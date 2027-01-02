import type { Page } from "@playwright/test";
import { BE_URL } from "./helpers";

/** Hold the visible chat in a nonterminal state while the real BE queue
 * remains available for deterministic busy-send routing assertions. */
export async function seedBusyComposer(page: Page, projectId: string, chatId: string) {
  await fetch(`${BE_URL}/api/chats/${chatId}/queue/mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "manual" }),
  });
  await fetch(`${BE_URL}/api/chats/${chatId}/queue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "seed" }),
  });

  const now = new Date().toISOString();
  const view = {
    id: chatId,
    project_id: projectId,
    worktree_id: null,
    title: "Busy chat",
    provider: "fake",
    model: "echo",
    effort: null,
    created_at: now,
    session_id: null,
    prompts: [
      {
        id: "busy-prompt",
        seq: 1,
        content: "working",
        events: [{ type: "thinking", text: "working" }],
        touched_paths: [],
        created_at: now,
      },
    ],
    prompts_total: 1,
    prompts_window: 50,
    events_per_prompt: 200,
  };
  await page.route(`**/api/chats/${chatId}`, (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(view),
    });
  });
}
