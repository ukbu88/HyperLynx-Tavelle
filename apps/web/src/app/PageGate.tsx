import { useEffect, useState, type ReactNode } from "react";

/**
 * Atomic readiness gate for cold page loads.
 *
 * - When `ready` is true (cached hit or resolved batch), renders a Fragment so
 *   direct-child `.page__content > *` selectors and `@keyframes glass-settle`
 *   apply to the complete final DOM with zero wrapper overhead.
 * - While `ready` is false, holds the canvas calm for `delayMs` so fast edge
 *   responses never flash partial counts or short skeletons that snap later.
 *   Only if a request genuinely runs longer than `delayMs` does a single calm
 *   placeholder card appear.
 */
export function PageGate({
  ready,
  delayMs = 180,
  children,
}: {
  ready: boolean;
  delayMs?: number;
  children: ReactNode;
}) {
  const [showFallback, setShowFallback] = useState(false);

  useEffect(() => {
    if (ready) {
      setShowFallback(false);
      return;
    }
    const timer = window.setTimeout(() => setShowFallback(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [ready, delayMs]);

  if (ready) return <>{children}</>;

  return (
    <div className="page-pending" aria-busy="true">
      {showFallback && (
        <div className="frame page-pending__card" aria-hidden="true">
          <div className="frame__state page-pending__lines">
            <span className="skeleton" style={{ width: "38%", height: "18px" }} />
            <span className="skeleton" style={{ width: "68%" }} />
            <span className="skeleton" style={{ width: "52%" }} />
          </div>
        </div>
      )}
    </div>
  );
}
