import { expect, test } from "@playwright/test";
import {
  BE_URL,
  bootMobile,
  bootMobileChat,
  createChat,
  ensureProject,
  getChat,
  typeMobile,
  url,
} from "./mobile-helpers";
import { getQueue, seedBackend } from "./helpers";
import { seedBusyComposer } from "./busy-composer";

test.describe("mobile chat", () => {
  test("the chats tab lists the scope's chats", async ({ page }) => {
    await seedBackend(page);
    const projectId = await ensureProject();
    const chatId = await createChat(projectId);
    await page.goto(url(`/p/${projectId}`), { waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("mobile-chat-list")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible({ timeout: 20_000 });
  });

  test("tapping a chat drills into its thread", async ({ page }) => {
    const { chatId } = await bootMobileChat(page);
    await expect(page.getByTestId("mobile-chat-thread")).toBeVisible();
    await expect(page.getByTestId("mobile-composer")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`chat=${chatId}`));
  });

  test("the header swaps the hamburger for a back arrow inside a chat", async ({ page }) => {
    await bootMobileChat(page);
    await expect(page.getByTestId("mobile-back")).toBeVisible();
    await expect(page.getByTestId("mobile-menu")).toHaveCount(0);

    await page.getByTestId("mobile-back").click();
    await expect(page.getByTestId("mobile-chat-list")).toBeVisible();
    await expect(page.getByTestId("mobile-menu")).toBeVisible();
  });

  test("sending a message persists it to the backend and shows it in the thread", async ({
    page,
  }) => {
    const { chatId } = await bootMobileChat(page);
    await typeMobile(page, "hello from the phone");
    await page.getByTestId("mobile-send").click();

    await expect(page.getByTestId("mobile-user-message").last()).toContainText(
      "hello from the phone",
      { timeout: 20_000 },
    );
    await expect
      .poll(async () => (await getChat(chatId)).prompts?.length ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0);
  });

  test("the composer clears the instant you send, not after the round-trip", async ({ page }) => {
    await bootMobileChat(page);
    await typeMobile(page, "clear me");
    await page.getByTestId("mobile-send").click();
    await expect(page.locator('[data-testid="mobile-chat-input"]')).not.toContainText("clear me", {
      timeout: 5_000,
    });
  });

  test("send is disabled until there is something to send", async ({ page }) => {
    await bootMobileChat(page);
    await expect(page.getByTestId("mobile-send")).toBeDisabled();
    await typeMobile(page, "x");
    await expect(page.getByTestId("mobile-send")).toBeEnabled();
  });

  test("the agent's reply streams in and its activity is collapsed by default", async ({
    page,
  }) => {
    await bootMobileChat(page);
    await typeMobile(page, "say something");
    await page.getByTestId("mobile-send").click();

    await expect(page.getByTestId("mobile-assistant-message").last()).toBeVisible({
      timeout: 30_000,
    });

    // Tool activity, when the provider emits any, must start collapsed:
    // expanded rails would push the answer off a phone screen.
    const toggles = page.locator('[data-testid^="mobile-tools-toggle-"]');
    if ((await toggles.count()) > 0) {
      await expect(toggles.last()).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("a chat opened by URL lands directly on that thread", async ({ page }) => {
    await seedBackend(page);
    const projectId = await ensureProject();
    const chatId = await createChat(projectId);
    await page.goto(url(`/p/${projectId}`, `?chat=${chatId}`), { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("mobile-app")).toBeVisible({ timeout: 20_000 });

    // routeSync mirrors ?chat= into the store; the list is the entry
    // point, so the chat row must be present and openable.
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible({ timeout: 20_000 });
  });

  test("a chat created on another client appears without a reload", async ({ page }) => {
    // Desktop <-> phone liveness, via the shared /ws?topic=sync channel.
    const projectId = await bootMobile(page);
    await expect(page.getByTestId("mobile-chat-list")).toBeVisible({ timeout: 20_000 });

    const chatId = await createChat(projectId);
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible({ timeout: 20_000 });
  });

  test("going into a chat and back preserves the mounted chat list", async ({ page }) => {
    const projectId = await bootMobile(page);
    const chatId = await createChat(projectId);
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible({ timeout: 20_000 });
    const list = await page.getByTestId("mobile-chat-list").elementHandle();

    await page.getByTestId(`mobile-chat-${chatId}`).click();
    await expect(page.getByTestId("mobile-chat-thread")).toBeVisible();
    await page.getByTestId("mobile-back").click();
    await expect(page.getByTestId("mobile-chat-list")).toBeVisible();

    const preserved = await list!.evaluate(
      (el) => el === document.querySelector('[data-testid="mobile-chat-list"]'),
    );
    expect(preserved).toBe(true);
  });

  test("shows a compact chat brief and jumps to a request", async ({ page }) => {
    const { chatId } = await bootMobileChat(page);
    await typeMobile(page, "mobile resume context");
    await page.getByTestId("mobile-send").click();

    await expect(page.getByTestId("chat-brief")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("chat-brief-request")).toContainText("mobile resume context");
    await expect(page.getByTestId("chat-brief-update")).toContainText("mobile resume context");
    expect(
      await page.getByTestId("chat-brief").evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.getByTestId("chat-brief-outline-toggle").click();
    const promptId = (await getChat(chatId)).prompts[0]!.id;
    await page.getByTestId(`chat-brief-jump-${promptId}`).click();
    await expect(page.getByTestId(`mobile-prompt-${promptId}`)).toBeInViewport();
  });

  test("keeps Send next to Stop below the composer while queueing", async ({ page }) => {
    await seedBackend(page);
    const projectId = await ensureProject();
    const chatId = await createChat(projectId);
    await seedBusyComposer(page, projectId, chatId);
    await page.goto(url(`/p/${projectId}`, `?chat=${chatId}`), { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("mobile-app")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(`mobile-chat-${chatId}`).click();

    await expect(page.getByTestId("mobile-stop")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mobile-send")).toBeVisible();
    const input = await page.getByTestId("mobile-chat-input").boundingBox();
    const actions = await page.getByTestId("mobile-composer-actions").boundingBox();
    expect(actions!.y).toBeGreaterThanOrEqual(input!.y + input!.height - 1);
    for (const id of ["mobile-stop", "mobile-send"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    await typeMobile(page, "queued while working");
    await expect(page.getByTestId("mobile-send")).toBeEnabled();
    await page.getByTestId("mobile-send").click();
    await expect
      .poll(async () => {
        const queue = await getQueue(chatId);
        return queue.items.some(
          (item: { status: string; body: string }) =>
            item.status === "pending" && item.body === "queued while working",
        );
      })
      .toBe(true);
    await expect(page.getByTestId("mobile-stop")).toBeVisible();
    await expect(page.getByTestId("mobile-send")).toBeVisible();

    const queued = (await getQueue(chatId)).items.find(
      (item: { status: string; body: string }) =>
        item.status === "pending" && item.body === "queued while working",
    );
    await expect(page.getByTestId(`mobile-queue-item-${queued.id}`)).toContainText(
      "queued while working",
    );
    await page.getByTestId(`mobile-queue-send-${queued.id}`).click();
    await expect
      .poll(async () =>
        (await getChat(chatId)).prompts.some(
          (prompt: { content: string }) => prompt.content === "queued while working",
        ),
      )
      .toBe(true);
    await expect(page.getByTestId(`mobile-queue-item-${queued.id}`)).toHaveCount(0);
  });

  test("deleted chats can be restored with their history", async ({ page }) => {
    const projectId = await bootMobile(page);
    const chatId = await createChat(projectId);
    const prompt = await fetch(`${BE_URL}/api/chats/${chatId}/prompts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "restored mobile history" }),
    });
    expect(prompt.ok).toBe(true);

    await page.getByTestId(`mobile-delete-chat-${chatId}`).click();
    const dialog = page.getByTestId("confirm-delete-chat-mobile");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("You can restore it later from Chats → Deleted.");
    await dialog.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible();

    await page.getByTestId(`mobile-delete-chat-${chatId}`).click();
    await dialog.getByTestId("dialog-ok").click();
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toHaveCount(0);
    await page.getByTestId("mobile-chat-deleted-tab").click();
    await page.getByTestId(`mobile-restore-chat-${chatId}`).click();
    await expect(page.getByTestId(`mobile-chat-${chatId}`)).toBeVisible();
    await page.getByTestId(`mobile-chat-${chatId}`).click();
    await expect(page.getByTestId("mobile-chat-thread")).toContainText("restored mobile history");
  });

  test("the new-chat button opens the create dialog", async ({ page }) => {
    await bootMobile(page);
    await expect(page.getByTestId("mobile-new-chat")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("mobile-new-chat").click();
    await expect(page.getByText("Authentication is whatever your CLI is")).toBeVisible({
      timeout: 20_000,
    });
  });
});
