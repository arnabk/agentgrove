import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render } from "@solidjs/testing-library";
import type { Project, Worktree } from "@/core/api/client";
import {
  clearScopeCompleted,
  markScopeCompleted,
  setActiveWork,
  setState,
} from "@/core/stores/app";
import NavDrawer from "@/shells/mobile/NavDrawer";

const project: Project = {
  id: "project-1",
  name: "Backend",
  root: "/tmp/backend",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const worktree: Worktree = {
  id: "worktree-1",
  project_id: project.id,
  branch: "feature/test",
  base_ref: "main",
  path: "/tmp/backend-worktree",
  status: "ready",
  pre_script: null,
  post_script: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("mobile navigation completion indicators", () => {
  beforeEach(() => {
    localStorage.clear();
    setActiveWork(new Set<string>());
    setState("selectedProjectId", null);
    setState("projects", [project]);
    setState("worktrees", { [project.id]: [worktree] });
  });

  afterEach(() => {
    clearScopeCompleted(project.id, null);
    clearScopeCompleted(project.id, worktree.id);
    setState("projects", []);
    setState("worktrees", {});
  });

  it("shows green finished dots for project roots and worktrees", async () => {
    markScopeCompleted(project.id, null);
    markScopeCompleted(project.id, worktree.id);
    const view = render(() => <NavDrawer onClose={() => {}} />);

    const root = await view.findByTestId(`mobile-attention-${project.id}`);
    expect(root.className).toContain("bg-success");

    fireEvent.click(view.getByTestId(`mobile-toggle-${project.id}`));
    const child = await view.findByTestId(`mobile-attention-wt-${worktree.id}`);
    expect(child.className).toContain("bg-success");
  });
});
