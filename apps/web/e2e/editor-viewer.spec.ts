import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { BASE, REPO_ROOT, ensureProject, seedBackend } from "./helpers";

test("opens image files in a fit/actual-size viewer without a text editor", async ({ page }) => {
  await seedBackend(page);
  const projectId = await ensureProject();
  const dir = path.join(REPO_ROOT, ".tmp", "editor-image-viewer");
  fs.mkdirSync(dir, { recursive: true });
  const image = path.join(dir, "preview.svg");
  fs.writeFileSync(
    image,
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" fill="#15151d"/><circle cx="80" cy="90" r="48" fill="#7c5cff"/><text x="150" y="100" fill="white" font-size="24">Preview</text></svg>',
  );

  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}?file=${encodeURIComponent(image)}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByTestId("editor-image-view")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () =>
      page.getByTestId("editor-image").evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(320);
  await expect(page.locator(".cm-content[contenteditable=true]")).toHaveCount(0);

  await expect(page.getByTestId("editor-image-fit")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("editor-image-actual").click();
  await expect(page.getByTestId("editor-image-actual")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("editor-image-fit")).toHaveAttribute("aria-pressed", "false");
});
