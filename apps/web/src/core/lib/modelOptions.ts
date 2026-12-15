/** One entry in a model dropdown.
 *
 *  Structurally identical to the UI layer's `SelectOption`, declared
 *  here instead of imported because `core/` is headless and must not
 *  depend on `ui/`. Assigning these to a `SelectOption[]` works by
 *  structural typing.
 */
export interface ModelOption {
  value: string;
  label: string;
  hint?: string;
}

/** Build the options for a model dropdown.
 *
 *  The option VALUE is always the raw model id, because that is what
 *  gets sent to the provider's CLI. Only the presentation varies:
 *
 *    1. When the provider supplies a display name (Claude reads them
 *       from the CLI's own model catalog — "Opus 5.5" for
 *       `claude-opus-5-5`), show that and demote the id to the hint.
 *    2. Otherwise show the id, with a hint derived from its shape: a
 *       dated id (`claude-sonnet-4-5-20250929`) yields "sonnet 4.5",
 *       and anything else is treated as a family alias that tracks the
 *       current release.
 *
 *  Shared by every model picker (new chat, chat settings, composer,
 *  settings) so they can't drift apart.
 */
export function buildModelOptions(
  models: string[],
  labels?: Record<string, string>,
): ModelOption[] {
  // Claude's pre-catalog ids look like `claude-<family>-<version>-<YYYYMMDD>`,
  // so an 8-digit suffix means a pinned release rather than an alias.
  const datedRe = /-(\d{8})$/;
  return models.map((m): ModelOption => {
    const name = labels?.[m];
    if (name && name !== m) return { value: m, label: name, hint: m };
    if (datedRe.test(m)) {
      const inner = m
        .replace(/^claude-/, "")
        .replace(/-\d{8}$/, "")
        .split("-");
      const family = inner.shift() ?? "";
      const version = inner.join(".");
      return { value: m, label: m, hint: version ? `${family} ${version}` : family };
    }
    return { value: m, label: m, hint: "→ latest" };
  });
}
