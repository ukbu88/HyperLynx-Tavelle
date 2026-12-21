import type { ReactNode } from "react";

/**
 * Wraps a route's content so navigation renders immediately with a subtle,
 * frost-safe settle instead of hiding the page behind a loading delay or blur.
 * Give it a key that changes with the route so each page settles cleanly.
 */
export function PageArrive({ children }: { children: ReactNode }) {
  return <div className="page__content">{children}</div>;
}
