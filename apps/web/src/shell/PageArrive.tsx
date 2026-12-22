import type { ReactNode } from "react";

/**
 * Wraps a route's content with a fresh key per pathname. Individual leaf surfaces
 * (cards, headers, controls) animate directly so this wrapper never creates a
 * CSS Backdrop Root that would flicker child frosted glass during navigation.
 */
export function PageArrive({ children }: { children: ReactNode }) {
  return <div className="page__content">{children}</div>;
}
