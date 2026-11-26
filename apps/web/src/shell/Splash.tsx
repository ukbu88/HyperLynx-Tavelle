import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import "../app/app.css";

/**
 * One card in the middle of the screen, under the Tavelle lockup. Everything
 * outside a workspace uses it: signing in, creating an account, accepting an
 * invitation, and the short "loading" and "nothing here for you" states.
 */
export function Splash({
  children,
  footer,
}: {
  children: ReactNode;
  /** A line under the card, such as the link to the other sign-in page. */
  footer?: ReactNode;
}) {
  return (
    <div className="splash">
      <div className="splash__column">
        <Link className="splash__brand" to="/" aria-label="Tavelle home">
          <span className="tavelle-mark" aria-hidden="true" />
          Tavelle
        </Link>
        <main className="splash__inner">{children}</main>
        {footer && <p className="splash__footer">{footer}</p>}
      </div>
    </div>
  );
}
