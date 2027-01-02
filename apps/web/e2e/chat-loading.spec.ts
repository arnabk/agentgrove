import { expect, test } from "@playwright/test";
import { BASE, BE_URL, createChat, ensureProject, seedBackend } from "./helpers";

test("shows a loading panel while an uncached chat is being fetched", async ({ page }) => {
  await seedBackend(page);
  const projectId = await ensureProject();
  const chatId = await createChat(projectId);

  let releaseFetch!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFetch = resolve;
  });
  await page.route(`**/api/chats/${chatId}`, async (route) => {
    await gate;
    await route.continue();
  });

  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}?chat=${chatId}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByTestId("chat-loading")).toBeVisible({ timeout: 20_000 });

  releaseFetch();
  await expect(page.getByTestId("chat-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId("chat-pane")).toBeVisible();
});

test("restores a recently viewed chat brief instantly after switching away", async ({ page }) => {
  await seedBackend(page);
  const projectId = await ensureProject();
  const chatA = await createChat(projectId);
  const chatB = await createChat(projectId);
  for (const [chatId, content] of [
    [chatA, "alpha context"],
    [chatB, "beta context"],
  ] as const) {
    const response = await fetch(`${BE_URL}/api/chats/${chatId}/prompts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    expect(response.ok).toBe(true);
  }
  const layout = await fetch(`${BE_URL}/api/layout/scope?project=${projectId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      blob: {
        activeTab: chatA,
        chatsHydrated: true,
        tabs: [
          { id: chatA, kind: "chat", title: "Chat A" },
          { id: chatB, kind: "chat", title: "Chat B" },
        ],
      },
    }),
  });
  expect(layout.ok).toBe(true);

  let aLoads = 0;
  let releaseReturn!: () => void;
  const returnGate = new Promise<void>((resolve) => {
    releaseReturn = resolve;
  });
  await page.route(`**/api/chats/${chatA}`, async (route) => {
    aLoads += 1;
    if (aLoads > 1) await returnGate;
    await route.continue();
  });

  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}?chat=${chatA}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByTestId("chat-brief-request")).toContainText("alpha context", {
    timeout: 20_000,
  });

  async function switchTo(index: number) {
    await page.getByTestId("all-tabs-select").getByRole("button").click();
    await page.getByRole("option").nth(index).click();
  }

  await switchTo(1);
  await expect(page.getByTestId("chat-brief-request")).toContainText("beta context");
  await switchTo(0);
  await expect(page.getByTestId("chat-brief-request")).toContainText("alpha context");
  await expect(page.getByTestId("chat-loading")).toHaveCount(0);
  releaseReturn();
});
