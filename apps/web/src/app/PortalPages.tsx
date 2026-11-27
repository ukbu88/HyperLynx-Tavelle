import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { PortalHome, PortalMe } from "@tavelle/contracts";
import { authClient } from "../lib/auth-client";
import { acceptPortalInvite, fetchPortalHome, fetchPortalMe } from "../lib/api";
import { withNextParam } from "../lib/auth-redirect";
import { useAmbient } from "../shell/Ambient";
import { AppNudges } from "../shell/AppNudges";
import { PageArrive } from "../shell/PageArrive";
import { Splash } from "../shell/Splash";
import { PortalHomeView, asPortalScreen, type PortalScreen } from "./PortalHomeView";
import "./app.css";

/**
 * The customer-facing environment. Deliberately simpler than the workspace:
 * one business, one account, only what has been shared.
 */
export function PortalPage() {
  const { data: session, isPending } = authClient.useSession();
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState<PortalMe | null>(null);
  const [home, setHome] = useState<PortalHome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userId = session?.user?.id;
  const accounts = me?.accounts ?? [];
  const wanted = params.get("account");
  const account = accounts.find((a) => a.accessId === wanted) ?? accounts[0] ?? null;
  const accessId = account?.accessId ?? null;

  // A customer in their portal is inside all three layers.
  useAmbient(account ? 3 : 1);

  const loadMe = useCallback(async () => {
    setError(null);
    const res = await fetchPortalMe();
    if (res.ok) setMe(res.data);
    else setError(res.error);
  }, []);

  useEffect(() => {
    if (userId) void loadMe();
  }, [userId, loadMe]);

  const loadHome = useCallback(async () => {
    if (!accessId) return;
    const res = await fetchPortalHome(accessId);
    if (res.ok) setHome(res.data.home);
    else setError(res.error);
  }, [accessId]);

  useEffect(() => {
    setHome(null);
    void loadHome();
  }, [loadHome]);

  // Each screen is in the address, so the phone's Back button returns to Home.
  const screen = asPortalScreen(params.get("view"));
  const showScreen = (next: PortalScreen) => {
    const to = new URLSearchParams(params);
    if (next === "home") to.delete("view");
    else to.set("view", next);
    setParams(to);
    window.scrollTo(0, 0);
  };

  if (isPending) return <Splash>Loading…</Splash>;
  if (!session?.user) return <Navigate to={withNextParam("/sign-in", "/portal")} replace />;

  if (error && !me) {
    return (
      <Splash>
        <p>Your portal didn’t load. {error}</p>
        <button type="button" className="btn btn--primary" onClick={() => void loadMe()}>
          Try again
        </button>
      </Splash>
    );
  }
  if (!me) return <Splash>Loading…</Splash>;

  if (!account) {
    return (
      <Splash>
        <h1 className="splash__title">No portal access for {me.user.email}</h1>
        <p>
          If you were invited, open the link in your invitation while signed in with
          the email address it was sent to. Otherwise, ask the business you work with
          for access.
        </p>
        <div className="splash__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void authClient.signOut()}
          >
            Sign out
          </button>
        </div>
      </Splash>
    );
  }

  return (
    <div className="portal">
      <header className="portal__bar">
        {/* The portal is Tavelle; whose account it is shows on the page itself. */}
        <div className="portal__brand">
          <span className="tavelle-mark" aria-hidden="true" />
          <span className="portal__business">Tavelle</span>
        </div>
        <div className="portal__account">
          {accounts.length > 1 && (
            <label className="portal__switch">
              <span className="portal__switch-label">Account</span>
              <select
                className="select-inline"
                value={account.accessId}
                onChange={(e) => setParams({ account: e.target.value }, { replace: true })}
              >
                {accounts.map((a) => (
                  <option key={a.accessId} value={a.accessId}>
                    {a.customerName} · {a.businessName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="portal__email">{me.user.email}</span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void authClient.signOut()}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="portal__main">
        {/* The account waits for its data, then its pieces come forward together. */}
        <PageArrive key={account.accessId}>
        {error && (
          <div className="frame">
            <div className="frame__state">
              <p>This account didn’t load. {error}</p>
            </div>
          </div>
        )}
        {!home && !error && (
          <div className="frame">
            <div className="frame__state">
              <span className="skeleton" style={{ width: "40%" }} />
            </div>
          </div>
        )}
        {home && screen === "home" && <AppNudges business={account.businessName} />}
        {home && (
          <PortalHomeView
            home={home}
            accessId={account.accessId}
            onChanged={loadHome}
            screen={screen}
            onScreen={showScreen}
          />
        )}
        </PageArrive>
      </main>
    </div>
  );
}

/** Lands from the invite link. The person must be signed in as the invited email. */
export function PortalAcceptPage() {
  const { data: session, isPending } = authClient.useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = `/portal/accept?token=${encodeURIComponent(token)}`;

  async function accept() {
    setBusy(true);
    setError(null);
    const res = await acceptPortalInvite(token);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    navigate(`/portal?account=${res.data.accessId}`, { replace: true });
  }

  if (isPending) return <Splash>Loading…</Splash>;

  if (!token) {
    return (
      <Splash>
        <h1 className="splash__title">This invite link is incomplete</h1>
        <p>Open the full link from your invitation, or ask for a new one.</p>
      </Splash>
    );
  }

  if (!session?.user) {
    return (
      <Splash>
        <h1 className="splash__title">You’ve been invited to a customer portal</h1>
        <p>
          Sign in, or create an account, with the email address the invitation was
          sent to. You’ll come straight back here.
        </p>
        <div className="splash__actions">
          <Link className="btn btn--primary" to={withNextParam("/sign-in", here)}>
            Sign in
          </Link>
          <Link className="btn btn--ghost" to={withNextParam("/sign-up", here)}>
            Create account
          </Link>
        </div>
      </Splash>
    );
  }

  return (
    <Splash>
      <h1 className="splash__title">Accept your portal invitation</h1>
      <p>
        You’re signed in as <strong>{session.user.email}</strong>.
      </p>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="splash__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void accept()}
        >
          {busy ? "Accepting…" : "Accept invitation"}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void authClient.signOut()}
        >
          Use a different email
        </button>
      </div>
    </Splash>
  );
}
