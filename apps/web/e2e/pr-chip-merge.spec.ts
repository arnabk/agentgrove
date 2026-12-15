// Left-rail PR/merge chip behaviour.
//
// Two user-reported bugs are encoded here as regression tests:
//
//   1. Clicking Merge hid the PR chip, then the drift re-fetch fired and
//      re-revealed it, because the forge can still report the PR as open
//      right after the merge call returns (`gh pr merge --auto` queues the
//      merge behind required checks). The chip must disappear and STAY gone.
//   2. A PR opened by an agent during a chat turn only showed up on the slow
//      60s drift poll. Finishing a chat turn in a worktree must re-fetch that
//      worktree's remote status within a few seconds.
//
// Everything the rail talks to is stubbed with `page.route` — the worktree
// list, remote-status and merge-pr — so no real git worktree, no `gh`/`glab`
// command and no backend writes are involved. The only live dependency is a
// project to navigate to, which is resolved (or seeded) via helpers, so this
// runs unchanged on a dev machine and in CI.

import { test, expect, Page, Route } from "@playwright/test";
import { BASE, ensureProject, seedBackend } from "./helpers";

type PrStub = {
  number: number;
  title: string;
  state: string;
  url: string;
  source: string;
  review_decision: string | null;
  checks_status?: string;
  mergeable?: boolean;
};

/** A PR/MR the rail will render a Merge button for. The gate in LeftRail is
 *  state open/opened AND (checks success OR (no checks AND mergeable)) AND
 *  review_decision approved|absent. */
function openPr(over: Partial<PrStub> = {}): PrStub {
  return {
    number: 999,
    title: "stubbed pr",
    state: "open",
    url: "https://example.invalid/pr/999",
    source: "gh",
    review_decision: null,
    checks_status: "success",
    mergeable: true,
    ...over,
  };
}

function remoteStatus(pr: PrStub | null, behind = 0) {
  return {
    behind,
    ahead: 1,
    tracking: "origin/stub",
    diverged: false,
    pr,
    forge: { cli_installed: true, install_hint: null },
  };
}

/** Visibility timeline: [msSinceAnchor, present] transitions. */
type Timeline = [number, boolean][];

/** Record every appearance/disappearance of `[data-testid=tid]` in the real
 *  DOM with sub-frame precision. Polling with `isVisible()` is too coarse:
 *  before the fix the chip was cleared and re-revealed inside the same task,
 *  so a 100 ms poll never saw the hidden state at all and the flicker was
 *  invisible to the test (though not to the user). */
async function startDomRecorder(page: Page, tid: string) {
  await page.evaluate((testid) => {
    const w = window as unknown as {
      __agRec?: Record<string, { t0: number; events: [number, boolean][] }>;
    };
    const sel = `[data-testid="${testid}"]`;
    const rec = { t0: performance.now(), events: [] as [number, boolean][] };
    w.__agRec = { ...(w.__agRec ?? {}), [testid]: rec };
    let last = !!document.querySelector(sel);
    rec.events.push([0, last]);
    const obs = new window.MutationObserver(() => {
      const now = !!document.querySelector(sel);
      if (now !== last) {
        last = now;
        rec.events.push([Math.round(performance.now() - rec.t0), now]);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }, tid);
}

async function readDomRecorder(page: Page, tid: string): Promise<Timeline> {
  return await page.evaluate((testid) => {
    const w = window as unknown as {
      __agRec?: Record<string, { events: [number, boolean][] }>;
    };
    return w.__agRec?.[testid]?.events ?? [];
  }, tid);
}

/** First transition to `want`, or null. */
function firstMs(tl: Timeline, want: boolean): number | null {
  const hit = tl.find(([, v]) => v === want);
  return hit ? hit[0] : null;
}

/** Time the chip came back AFTER first disappearing, or null. */
function reappearedMs(tl: Timeline): number | null {
  const hiddenIdx = tl.findIndex(([, v]) => v === false);
  if (hiddenIdx < 0) return null;
  const back = tl.slice(hiddenIdx + 1).find(([, v]) => v === true);
  return back ? back[0] : null;
}

function fmt(tl: Timeline): string {
  return tl.map(([ms, v]) => `${ms}:${v ? "present" : "absent"}`).join(",");
}

/** The worktree under test. It is injected into the rail by intercepting the
 *  worktree-list endpoint, so no real git worktree is created and nothing is
 *  written to the backend. Every endpoint the rail calls for this id
 *  (remote-status, merge-pr) is stubbed, so the id never has to exist. */
const WT_ID = "01a00000-0000-7000-8000-00000000c419";

function syntheticWorktree(projectId: string) {
  const now = new Date().toISOString();
  return {
    id: WT_ID,
    project_id: projectId,
    branch: "pr-chip-spec",
    base_ref: "main",
    path: "/tmp/pr-chip-spec",
    status: "ready",
    pre_script: null,
    post_script: null,
    created_at: now,
    updated_at: now,
    removed_at: null,
  };
}

/** Mutable stub state + a timestamped request log, shared with the routes. */
type Harness = {
  /** current remote-status payload for the worktree under test */
  pr: PrStub | null;
  /** `behind` count reported by remote-status */
  behind: number;
  /** rows returned by GET /api/chats/active */
  activeChats: { chat_id: string; project_id: string; worktree_id: string | null }[];
  /** ms since harness start, one entry per intercepted remote-status call */
  statusCalls: number[];
  mergeCalls: number[];
  t0: number;
};

function newHarness(over: Partial<Harness> = {}): Harness {
  return {
    pr: null,
    behind: 0,
    activeChats: [],
    statusCalls: [],
    mergeCalls: [],
    t0: Date.now(),
    ...over,
  };
}

async function installRoutes(page: Page, wtId: string, h: Harness) {
  // Inject the worktree under test into the rail. Scoped to the project under
  // test: the rail renders rows for every expanded project, so intercepting
  // all of them would repeat this id once per project and break the
  // strict-mode locator. Other projects keep serving their real worktrees.
  await page.route(`**/api/projects/${projectId}/worktrees`, async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([syntheticWorktree(projectId)]),
    });
  });
  await page.route(`**/api/worktrees/${wtId}/remote-status`, async (route: Route) => {
    h.statusCalls.push(Date.now() - h.t0);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(remoteStatus(h.pr, h.behind)),
    });
  });
  await page.route(`**/api/worktrees/${wtId}/merge-pr`, async (route: Route) => {
    h.mergeCalls.push(Date.now() - h.t0);
    await route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/chats/active", async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(h.activeChats),
    });
  });
}

async function openRail(page: Page, wtId: string) {
  await page.goto(`${BASE.replace(/\/$/, "")}/p/${projectId}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("app-root")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId(`worktree-${wtId}`)).toBeVisible({ timeout: 20_000 });
}

/** Resolved once for the run: an existing project, or a freshly-seeded one
 *  rooted at the repo (helpers.ensureProject), so this spec runs on any
 *  machine and in CI rather than against a hardcoded id. */
let projectId = "";

test.describe("left rail PR/merge chip", () => {
  const wtId = WT_ID;

  test.beforeAll(async () => {
    projectId = await ensureProject();
  });

  // H1 — bug 1. The forge keeps reporting the PR as open for the whole test
  // (queued auto-merge / lagging API). The chip must go away on click and not
  // come back while the reconcile window is open.
  test("merge click clears the chip and it stays cleared while the forge still reports open", async ({
    page,
  }) => {
    const h = newHarness({ pr: openPr() });
    await seedBackend(page);
    await installRoutes(page, wtId, h);
    await openRail(page, wtId);

    await expect(page.getByTestId(`pr-${wtId}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`merge-pr-${wtId}`)).toBeVisible();

    const clickedAt = Date.now();
    await startDomRecorder(page, `pr-${wtId}`);
    await page.getByTestId(`merge-pr-${wtId}`).click();
    // Watch for 12s. The forge stub keeps saying "open" the whole time, which
    // is exactly what made the chip flicker back before the fix.
    await page.waitForTimeout(12_000);
    const tl = await readDomRecorder(page, `pr-${wtId}`);
    const hiddenAt = firstMs(tl, false);
    const backAt = reappearedMs(tl);
    console.log(
      `[H1] watched_ms=${Date.now() - clickedAt} absent_at_ms=${hiddenAt ?? "never"} ` +
        `reappeared_at_ms=${backAt ?? "never"} timeline=${fmt(tl)} ` +
        `merge_calls=${JSON.stringify(h.mergeCalls)} ` +
        `status_calls=${JSON.stringify(h.statusCalls)}`,
    );
    expect(h.mergeCalls.length).toBe(1);
    expect(hiddenAt, "PR chip must be cleared on click").not.toBeNull();
    expect(backAt, "PR chip must not reappear while the merge is reconciling").toBeNull();
  });

  // H4 — same flow with a GitLab-shaped payload. Stubbed payload only; real
  // `glab` auth is revoked on this machine, so this is NOT a real MR.
  test("glab-shaped MR behaves identically (stubbed payload, not a real MR)", async ({ page }) => {
    // No pipeline at all (common on GitLab MRs) + mergeable, which is the
    // other branch of LeftRail's merge gate.
    const mr = openPr({ source: "glab", state: "opened", mergeable: true });
    delete mr.checks_status;
    const h = newHarness({ pr: mr });
    await seedBackend(page);
    await installRoutes(page, wtId, h);
    await openRail(page, wtId);

    const chip = page.getByTestId(`pr-${wtId}`);
    await expect(chip).toBeVisible({ timeout: 15_000 });
    await expect(chip).toContainText("MR #999");

    const clickedAt = Date.now();
    await startDomRecorder(page, `pr-${wtId}`);
    await page.getByTestId(`merge-pr-${wtId}`).click();
    await page.waitForTimeout(10_000);
    const tl = await readDomRecorder(page, `pr-${wtId}`);
    const hiddenAt = firstMs(tl, false);
    const backAt = reappearedMs(tl);
    console.log(
      `[H4] watched_ms=${Date.now() - clickedAt} absent_at_ms=${hiddenAt ?? "never"} ` +
        `reappeared_at_ms=${backAt ?? "never"} timeline=${fmt(tl)} ` +
        `merge_calls=${JSON.stringify(h.mergeCalls)}`,
    );
    expect(hiddenAt, "MR chip must be cleared on click").not.toBeNull();
    expect(backAt, "MR chip must not reappear while the merge is reconciling").toBeNull();
  });

  // H3 — regression guard. After the reconcile window expires with the PR
  // still genuinely open, the truthful state must come back. ~35s of real
  // wall clock; the 30s window lives in LeftRail.reconcileAfterMerge.
  test("a genuinely still-open PR comes back after the reconcile window", async ({ page }) => {
    test.setTimeout(120_000);
    const h = newHarness({ pr: openPr() });
    await seedBackend(page);
    await installRoutes(page, wtId, h);
    await openRail(page, wtId);

    await expect(page.getByTestId(`pr-${wtId}`)).toBeVisible({ timeout: 15_000 });
    const clickedAt = Date.now();
    await startDomRecorder(page, `pr-${wtId}`);
    await startDomRecorder(page, `drift-${wtId}`);
    await page.getByTestId(`merge-pr-${wtId}`).click();
    // While reconciling, the branch also falls behind its remote. The
    // reconcile guard must suppress ONLY the PR chip: drift has to keep
    // updating, or the whole row goes stale for the full 30s window.
    h.behind = 3;
    await page.waitForTimeout(45_000);
    const tl = await readDomRecorder(page, `pr-${wtId}`);
    const driftTl = await readDomRecorder(page, `drift-${wtId}`);
    const hiddenAt = firstMs(tl, false);
    const backAt = reappearedMs(tl);
    console.log(
      `[H3] watched_ms=${Date.now() - clickedAt} absent_at_ms=${hiddenAt ?? "never"} ` +
        `restored_at_ms=${backAt ?? "never"} timeline=${fmt(tl)} ` +
        `drift_chip_timeline=${fmt(driftTl)} status_calls=${JSON.stringify(h.statusCalls)}`,
    );
    expect(hiddenAt, "PR chip must be cleared on click").not.toBeNull();
    expect(backAt, "a genuinely open PR must come back, not stay hidden").not.toBeNull();
    expect(backAt!, "must not come back before the reconcile window ends").toBeGreaterThan(25_000);
    // The reconcile guard must be scoped to the PR field. The ↓behind
    // chip appeared 144ms after the flip before the guard was narrowed,
    // and 30.7s after it while the guard swallowed the whole payload.
    const driftAt = firstMs(driftTl, true);
    expect(driftAt, "drift chip must appear while the merge reconciles").not.toBeNull();
    expect(driftAt!, "drift must not be frozen for the reconcile window").toBeLessThan(10_000);
  });

  // H2 — bug 2. A chat turn finishes in this worktree while a PR has just
  // been opened; the chip must appear within seconds, not on the 60s poll.
  test("a finished chat turn refreshes that worktree's PR state within seconds", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const chatId = "11111111-1111-1111-1111-111111111111";
    const h = newHarness({
      pr: null, // no PR yet
      activeChats: [{ chat_id: chatId, project_id: projectId, worktree_id: wtId }],
    });
    await seedBackend(page);
    await installRoutes(page, wtId, h);
    await openRail(page, wtId);

    // No chip while there is no PR.
    await expect(page.getByTestId(`pr-${wtId}`)).toBeHidden();
    // Let the 3s active-chats poll observe the chat as RUNNING at least twice
    // (the first poll is skipped by design, and the scope map is filled at the
    // end of each poll).
    await page.waitForTimeout(8_000);

    // The agent opened a PR and the turn finished, in the same instant.
    const callsBefore = h.statusCalls.length;
    await startDomRecorder(page, `pr-${wtId}`);
    h.pr = openPr();
    h.activeChats = [];
    const flippedAt = Date.now();

    let appearedMs: number | null;
    try {
      await expect(page.getByTestId(`pr-${wtId}`)).toBeVisible({ timeout: 65_000 });
      appearedMs = firstMs(await readDomRecorder(page, `pr-${wtId}`), true);
    } catch {
      appearedMs = null;
    }
    const afterFlip = h.statusCalls.slice(callsBefore).map((t) => t - (flippedAt - h.t0));
    console.log(
      `[H2] chip_appeared_after_ms=${appearedMs ?? "never(65s)"} ` +
        `status_calls_after_flip_ms=${JSON.stringify(afterFlip)}`,
    );
    expect(appearedMs, "PR chip must appear after the turn finished").not.toBeNull();
    expect(appearedMs!, "must be event-driven, not the 60s drift poll").toBeLessThan(10_000);
  });
});
