import { expect, test } from "@playwright/test";
import { BASE, BE_URL, createChat, ensureProject, seedBackend } from "./helpers";

test("all open tabs stay reachable without a horizontal tab bar", async ({ page }) => {
  await seedBackend(page);
  const projectId = await ensureProject();
  const chatIds: string[] = [];
  for (let i = 0; i < 9; i++) chatIds.push(await createChat(projectId));

  const layout = await fetch(`${BE_URL}/api/layout/scope?project=${projectId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      blob: {
        activeTab: chatIds[8],
        chatsHydrated: true,
        tabs: chatIds.map((id, i) => ({ id, kind: "chat", title: `Chat ${i + 1}` })),
      },
    }),
  });
  expect(layout.ok).toBe(true);

  await page.route("**/api/chats/active", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{ chat_id: chatIds[0], project_id: projectId, worktree_id: null }]),
    }),
  );
  await page.addInitScript((chatId) => {
    localStorage.setItem("ag-completed-scopes", JSON.stringify([`chat::${chatId}`]));
  }, chatIds[1]);

  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}?chat=${chatIds[8]}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByTestId("tab-strip")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("tab-strip-scroll")).toHaveCount(0);
  await expect(page.getByTestId(`tab-${chatIds[8]}`)).toBeVisible();
  await expect(page.getByTestId(`tab-${chatIds[0]}`)).toHaveCount(0);
  await expect(page.locator('[data-testid="active-tab-slot"] [aria-selected]')).toHaveCount(1);
  await page.getByTestId(`tab-pin-${chatIds[8]}`).click();
  await expect(page.getByTestId(`tab-pin-${chatIds[8]}`)).toHaveAttribute("aria-label", /Unpin/);

  const switcher = page.getByTestId("all-tabs-select");
  await expect(switcher).toBeVisible();
  await switcher.getByRole("button").click();
  await expect(page.getByRole("option")).toHaveCount(9);
  const working = page.getByTestId(`select-option-working-${chatIds[0]}`);
  const finished = page.getByTestId(`select-option-finished-${chatIds[1]}`);
  await expect(working).toBeVisible();
  await expect(working).toHaveClass(/bg-accent/);
  await expect(finished).toBeVisible();
  await expect(finished).toHaveClass(/bg-success/);
  const visibleOptions = await page.getByRole("option").evaluateAll(
    (options) =>
      options.filter((option) => {
        const rect = option.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return hit?.closest('[role="option"]') === option;
      }).length,
  );
  expect(visibleOptions).toBeGreaterThan(5);

  await page.getByRole("option").nth(1).click({ timeout: 5_000 });
  await expect(page).toHaveURL(new RegExp(`chat=${chatIds[1]}`));
  await expect(page.getByTestId(`tab-${chatIds[1]}`)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId(`tab-${chatIds[8]}`)).toBeVisible();

  await switcher.getByRole("button").click();
  await expect(finished).toHaveCount(0);
  await expect(working).toBeVisible();
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => {
      const snapshot = await (await fetch(`${BE_URL}/api/layout`)).json();
      const scope = snapshot.scopes.find(
        (item: { project_id: string; worktree_id: string }) =>
          item.project_id === projectId && item.worktree_id === "",
      );
      return scope?.blob.tabs.some(
        (tab: { id: string; pinned?: boolean }) => tab.id === chatIds[8] && tab.pinned === true,
      );
    })
    .toBe(true);
  await page.reload();
  await expect(page.getByTestId(`tab-${chatIds[8]}`)).toBeVisible({ timeout: 20_000 });
  await page.getByTestId(`tab-pin-${chatIds[8]}`).click();
  await expect(page.getByTestId(`tab-${chatIds[8]}`)).toHaveCount(0);
});

test("many pinned chats keep All tabs reachable at the desktop width floor", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await seedBackend(page);
  const projectId = await ensureProject();
  const chatIds: string[] = [];
  for (let i = 0; i < 9; i++) chatIds.push(await createChat(projectId));
  const layout = await fetch(`${BE_URL}/api/layout/scope?project=${projectId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      blob: {
        activeTab: chatIds[0],
        chatsHydrated: true,
        tabs: chatIds.map((id, i) => ({
          id,
          kind: "chat",
          title: `Pinned chat ${i + 1}`,
          pinned: true,
        })),
      },
    }),
  });
  expect(layout.ok).toBe(true);

  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}?chat=${chatIds[0]}`, {
    waitUntil: "domcontentloaded",
  });
  const switcher = page.getByTestId("all-tabs-select");
  await expect(switcher).toBeVisible({ timeout: 20_000 });
  const switcherBox = (await switcher.boundingBox())!;
  expect(switcherBox.x + switcherBox.width).toBeLessThanOrEqual(1024);

  const last = page.getByTestId(`tab-${chatIds[8]}`);
  await last.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "end" }));
  const lastBox = (await last.boundingBox())!;
  expect(lastBox.x + lastBox.width).toBeLessThanOrEqual(switcherBox.x);
  await switcher.getByRole("button").click();
  await expect(page.getByRole("option")).toHaveCount(9);
});
