import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Field } from "../app/ui";
import { authClient } from "../lib/auth-client";
import { acceptInvite } from "../lib/api";
import { acceptInvitePath, withNextParam } from "../lib/auth-redirect";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";

/** Joining a team. The person must be signed in as the invited email. */
export function AcceptInvitePage() {
  useAmbient(1);
  const [params] = useSearchParams();
  const tokenFromUrl = useMemo(() => params.get("token") ?? "", [params]);
  const [token, setToken] = useState(tokenFromUrl);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const navigate = useNavigate();
  const { data: session, isPending } = authClient.useSession();

  const inviteReturn = acceptInvitePath(token || tokenFromUrl);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result = await acceptInvite(token.trim());
      if (!result.ok) {
        setError(result.error);
        return;
      }
      navigate("/app");
    } finally {
      setPending(false);
    }
  }

  if (isPending) return <Splash>Loading…</Splash>;

  if (!session?.user) {
    return (
      <Splash>
        <h1 className="splash__title">You’ve been invited to a team</h1>
        <p>
          Sign in, or create an account, with the email address the invitation was
          sent to. You’ll come straight back here.
        </p>
        <div className="splash__actions">
          <Link className="btn btn--primary" to={withNextParam("/sign-in", inviteReturn)}>
            Sign in
          </Link>
          <Link className="btn btn--ghost" to={withNextParam("/sign-up", inviteReturn)}>
            Create account
          </Link>
        </div>
      </Splash>
    );
  }

  return (
    <Splash>
      <h1 className="splash__title">Accept your invitation</h1>
      <p>
        You’re signed in as <strong>{session.user.email}</strong>.
      </p>

      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        {/* The link normally carries the code; ask for it only when it's missing. */}
        {!tokenFromUrl && (
          <Field label="Invitation code" hint="The long code at the end of your invitation link.">
            <input
              type="text"
              required
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
        )}
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        <div className="splash__actions">
          <button type="submit" className="btn btn--primary" disabled={pending}>
            {pending ? "Accepting…" : "Accept invitation"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void authClient.signOut()}
          >
            Use a different email
          </button>
        </div>
      </form>
    </Splash>
  );
}
