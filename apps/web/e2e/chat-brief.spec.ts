import { expect, test } from "@playwright/test";
import { BE_URL, bootstrapWithChat, getChat } from "./helpers";

test("chat brief resumes context and jumps to an earlier request", async ({ page }) => {
  const chatId = await bootstrapWithChat(page);
  await fetch(`${BE_URL}/api/chats/${chatId}/queue/mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "auto" }),
  });
  for (let i = 0; i < 6; i++) {
    await fetch(`${BE_URL}/api/chats/${chatId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: `request-${i} ${"x".repeat(1000)}` }),
    });
  }
  await expect.poll(async () => (await getChat(chatId)).prompts.length).toBe(6);
  const prompts = (await getChat(chatId)).prompts;

  await expect(page.getByTestId("chat-brief")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("chat-brief-request")).toContainText("request-5");
  await expect(page.getByTestId("chat-brief-update")).toContainText("request-5");
  await expect(page.getByTestId("chat-brief-goal")).toContainText("test chat");
  expect(
    await page.getByTestId("chat-brief").evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);

  const timeline = page.locator('[data-testid="chat-timeline"]').filter({ visible: true }).first();
  await expect
    .poll(async () => timeline.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(100);
  await expect.poll(async () => timeline.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const before = await timeline.evaluate((el) => el.scrollTop);

  await page.getByTestId("chat-brief-outline-toggle").click();
  await page.getByTestId(`chat-brief-jump-${prompts[0]!.id}`).click();
  await expect.poll(async () => timeline.evaluate((el) => el.scrollTop)).toBeLessThan(before);
  await expect(page.getByTestId(`prompt-${prompts[0]!.id}`)).toBeInViewport();
});

test("chat brief can be collapsed and remembers that choice", async ({ page }) => {
  const chatId = await bootstrapWithChat(page);
  await fetch(`${BE_URL}/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "remember this context" }),
  });
  await expect(page.getByTestId("chat-brief")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("chat-brief-toggle").click();
  await expect(page.getByTestId("chat-brief-toggle")).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(page.getByTestId("chat-brief-toggle")).toHaveAttribute("aria-expanded", "false", {
    timeout: 20_000,
  });
});
