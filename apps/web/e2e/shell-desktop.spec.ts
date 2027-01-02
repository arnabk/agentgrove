import { expect, test } from "@playwright/test";
import { BASE, createChat, ensureProject, getChat, seedBackend } from "./helpers";

/**
 * Guards the lazy shell split: the desktop shell is now a code-split
 * chunk behind shell.tsx rather than a static import from main.tsx, so
 * a broken dynamic import would surface as an empty page rather than a
 * build error.
 *
 * Seeds a project first — with an empty database the desktop shell
 * renders the Welcome screen instead of the rail and tab strip, which
 * is correct but tells us nothing about whether the chunk loaded. That
 * empty-database path is `verify-live.spec.ts`'s job, so verify.sh runs
 * this file as a separate invocation after it.
 */
test.describe("desktop shell", () => {
  test.beforeEach(async ({ page }) => {
    await seedBackend(page);
  });

  test("mounts the full workspace chrome", async ({ page }) => {
    const projectId = await ensureProject();
    await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}`, {
      waitUntil: "domcontentloaded",
    });

    await expect(page.getByTestId("app-root")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("left-rail")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("tab-strip")).toBeVisible();
    await expect(page.getByTestId("right-sidebar")).toBeVisible();
    await expect(page.getByTestId("top-indicators")).toBeVisible();
    // And no mobile shell leaked in.
    await expect(page.getByTestId("mobile-tab-bar")).toHaveCount(0);
  });

  test("switching to another open tab after a full reload works", async ({ page }) => {
    // Regression: the initial URL->store effect tracked selectedChatId(),
    // so after any page load every tab click re-applied the loaded
    // ?chat= and snapped back to that chat.
    const projectId = await ensureProject();
    const a = await createChat(projectId);
    const b = await createChat(projectId);
    const [aTitle, bTitle] = await Promise.all([
      getChat(a).then((chat) => chat.title),
      getChat(b).then((chat) => chat.title),
    ]);
    const base = `${BASE.replace(/\/$/, "")}/p/${projectId}`;
    // Open both so each has a tab, ending on A.
    await page.goto(`${base}?chat=${b}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId(`tab-${b}`)).toBeVisible({ timeout: 25_000 });
    // Let the debounced layout save persist B's tab before navigating.
    await page.waitForTimeout(2_000);
    await page.goto(`${base}?chat=${a}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId(`tab-${a}`)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId(`tab-${b}`)).toHaveCount(0);

    async function switchTo(title: string, chatId: string) {
      await page.getByTestId("all-tabs-select").getByRole("button").click();
      await page.getByRole("option").filter({ hasText: title }).click();
      await expect(page).toHaveURL(new RegExp(`chat=${chatId}`));
    }
    await switchTo(bTitle, b);
    await switchTo(aTitle, a);
  });

  test("keeps its 1024px width floor", async ({ page }) => {
    // The floor is now scoped to [data-shell="desktop"]; losing it would
    // let the desktop layout collapse instead of scrolling. Independent
    // of whether any project exists.
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("app-root")).toBeVisible({ timeout: 25_000 });
    await expect(page.locator("#root")).toHaveAttribute("data-shell", "desktop");

    const minWidth = await page.evaluate(
      () => getComputedStyle(document.getElementById("root")!).minWidth,
    );
    expect(minWidth).toBe("1024px");
  });
});
