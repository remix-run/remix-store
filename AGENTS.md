# Agent Notes

Load `.agents/skills/remix-store/SKILL.md` for app structure, conventions, and
verification steps.

## Browser Support

This project's Baseline target is **Baseline Widely available**. Newer Baseline
or Limited-availability web platform features (such as `popover`,
`<dialog closedby>`, CSS Anchor Positioning, or `text-wrap`) may be used when
they degrade cleanly as progressive enhancement or include a lightweight
feature-detected fallback.

## Pending Dependency Cleanup

### Drop the remaining pnpm override when upstream catches up

The `undici` override in `pnpm-workspace.yaml` patches a vulnerable transitive
dependency of `@shopify/mini-oxygen` 4.4.0:

- `undici`: Miniflare 4 (`4.20260730.0`) still pins 7.28.0, which is affected
  by advisories fixed in 7.29.1 and 7.30.1.

Whenever you touch dependencies (especially when bumping
`@shopify/mini-oxygen`):

1. Remove the override, run `pnpm install`, and check what `pnpm why undici`
   resolves to without it.
2. Check that version against the GitHub advisory database
   (`gh api "/advisories?ecosystem=npm&affects=undici"`). `pnpm audit` does not
   work through Shopify's package proxy. Restore the override if the resolved
   version still has open advisories.
3. Verify with `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build:oxygen`,
   and `pnpm dev:oxygen` or `pnpm preview:oxygen`, since MiniOxygen runs the
   local Worker.
4. Delete the `overrides` block (and its comment) from `pnpm-workspace.yaml`
   and delete this section once no overrides remain.

### Drop the `@remix-run/component` patch when upstream fixes `workerd` global-scope `AbortSignal.abort()`

`patches/@remix-run__component@1.5.0.patch` (registered in
`pnpm-workspace.yaml`) lazily initializes `sharedAbortedSignal` in
`dist/runtime/vdom.js`. In `@remix-run/component@1.5.0` (shipped with
`remix@3.5.0`), calling `AbortSignal.abort()` at module top-level causes
Cloudflare Workers / Shopify Oxygen (`workerd`) to fail Worker startup with
`Disallowed operation called within global scope`.

On the next `remix` / `@remix-run/component` upgrade:

1. Remove `patchedDependencies` from `pnpm-workspace.yaml` and delete
   `patches/@remix-run__component@1.5.0.patch`.
2. Run `pnpm install` and `pnpm test:e2e:oxygen` to verify `workerd` starts
   cleanly without the patch.
3. Delete this section once the patch is no longer needed.
