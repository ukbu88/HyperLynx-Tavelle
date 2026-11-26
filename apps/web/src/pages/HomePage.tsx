import { Link } from "react-router-dom";
import { authClient } from "../lib/auth-client";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";

export function HomePage() {
  useAmbient(1);
  const { data: session } = authClient.useSession();
  const email = session?.user?.email ?? null;

  return (
    <Splash>
      <h1 className="splash__title">Tavelle</h1>
      <p>
        Customer management and client portals for the businesses you run. Access is
        by invitation.
      </p>
      {email && (
        <p>
          You’re signed in as <strong>{email}</strong>.
        </p>
      )}
      <div className="splash__actions">
        {email ? (
          <>
            <Link className="btn btn--primary" to="/app">
              Open workspace
            </Link>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void authClient.signOut()}
            >
              Sign out
            </button>
          </>
        ) : (
          <>
            <Link className="btn btn--primary" to="/sign-in">
              Sign in
            </Link>
            <Link className="btn btn--ghost" to="/sign-up">
              Create account
            </Link>
          </>
        )}
      </div>
    </Splash>
  );
}
