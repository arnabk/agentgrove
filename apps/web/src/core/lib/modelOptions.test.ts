import { describe, it, expect } from "vitest";
import { buildModelOptions } from "./modelOptions";

describe("buildModelOptions", () => {
  it("prefers the provider's display name and keeps the id as the hint", () => {
    const got = buildModelOptions(["claude-opus-5-5"], { "claude-opus-5-5": "Opus 5.5" });
    expect(got).toEqual([{ value: "claude-opus-5-5", label: "Opus 5.5", hint: "claude-opus-5-5" }]);
  });

  it("always keeps the id as the option value so the CLI gets the real model", () => {
    const got = buildModelOptions(["claude-sonnet-5"], { "claude-sonnet-5": "Sonnet 5" });
    expect(got[0]!.value).toBe("claude-sonnet-5");
  });

  it("marks a bare family alias as resolving to the latest release", () => {
    // Aliases carry no version: Anthropic resolves them server-side, so
    // there is nothing to show but the promise that it tracks current.
    expect(buildModelOptions(["opus"], {})).toEqual([
      { value: "opus", label: "opus", hint: "→ latest" },
    ]);
  });

  it("falls back to parsing a dated id when no label is supplied", () => {
    // Pre-catalog ids look like claude-<family>-<version>-<YYYYMMDD>.
    expect(buildModelOptions(["claude-sonnet-4-5-20250929"], {})).toEqual([
      {
        value: "claude-sonnet-4-5-20250929",
        label: "claude-sonnet-4-5-20250929",
        hint: "sonnet 4.5",
      },
    ]);
  });

  it("tolerates a missing label map", () => {
    expect(buildModelOptions(["opus"], undefined)).toEqual([
      { value: "opus", label: "opus", hint: "→ latest" },
    ]);
  });

  it("keeps the given order and does not invent entries", () => {
    const got = buildModelOptions(["sonnet", "claude-opus-5-5"], {
      "claude-opus-5-5": "Opus 5.5",
    });
    expect(got.map((o) => o.value)).toEqual(["sonnet", "claude-opus-5-5"]);
  });
});
