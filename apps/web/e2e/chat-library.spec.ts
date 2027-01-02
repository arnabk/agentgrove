import { expect, test } from "@playwright/test";
import { bootstrapWithChat, createChat } from "./helpers";

test("desktop can open an active chat that is not in its tab strip", async ({ page }) => {
  await bootstrapWithChat(page);
  const projectId = new URL(page.url()).pathname.split("/")[2]!;
  const hiddenChatId = await createChat(projectId);

  // Mobile lists every active server chat. Desktop keeps a curated tab
  // strip, so this new chat is deliberately not open there yet.
  await expect(page.getByTestId(`tab-${hiddenChatId}`)).toHaveCount(0);

  await page.getByTestId(`project-menu-${projectId}`).click();
  await page.getByTestId(`chat-history-${projectId}`).click();
  await expect(page.getByTestId("chat-history-dialog")).toBeVisible();
  await page.getByTestId(`chat-open-${hiddenChatId}`).click();

  await expect(page.getByTestId("chat-history-dialog")).toHaveCount(0);
  await expect(page.getByTestId(`tab-${hiddenChatId}`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`chat=${hiddenChatId}`));
});

test("desktop close removes only the local tab and keeps the chat reopenable", async ({ page }) => {
  const chatId = await bootstrapWithChat(page);
  const projectId = new URL(page.url()).pathname.split("/")[2]!;
  const deletions: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE" && request.url().endsWith(`/api/chats/${chatId}`)) {
      deletions.push(request.url());
    }
  });

  await page.getByTestId(`tab-close-${chatId}`).click();
  await expect(page.getByTestId(`tab-${chatId}`)).toHaveCount(0);

  await page.getByTestId(`project-menu-${projectId}`).click();
  await page.getByTestId(`chat-history-${projectId}`).click();
  await expect(page.getByTestId(`chat-open-${chatId}`)).toBeVisible();
  expect(deletions).toEqual([]);

  await page.getByTestId(`chat-open-${chatId}`).click();
  await expect(page.getByTestId(`tab-${chatId}`)).toBeVisible();
});
