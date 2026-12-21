import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { Customer, PortalHome, PortalMe } from "@tavelle/contracts";
import { authClient } from "../lib/auth-client";
import {
  acceptPortalInvite,
  fetchPortalHome,
  fetchPortalMe,
  listCustomers,
  previewPortal,
} from "../lib/api";
import { withNextParam } from "../lib/auth-redirect";
import { useAmbient } from "../shell/Ambient";
import { AppNudges } from "../shell/AppNudges";
import { PageArrive } from "../shell/PageArrive";
import { Splash } from "../shell/Splash";
import {
  PortalHomeView,
  asPortalScreen,
  portalMobileTabs,
  type PortalScreen,
} from "./PortalHomeView";
import { Icon } from "./ui";
import "./app.css";

function PortalBottomNav({
  home,
  current,
  onSelect,
}: {
  home: PortalHome | null;
  current: PortalScreen;
  onSelect: (screen: PortalScreen) => void;
}) {
  if (!home) return null;
  const tabs = portalMobileTabs(home);
  if (tabs.length < 2) return null;
  return (
    <nav className="bnav bnav--portal" aria-label="Portal sections">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          className={current === t.key ? "bnav__item bnav__item--active" : "bnav__item"}
          aria-current={current === t.key ? "page" : undefined}
          onClick={() => onSelect(t.key)}
        >
          <span className="bnav__icon">
            <Icon name={t.icon} />
            {t.alert && <span className="bnav__dot" aria-hidden="true" />}
          </span>
          <span className="bnav__label">{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

/**
 * The customer-facing environment. Deliberately simpler than the workspace:
 * one business, one account, only what has been shared.
 *
 * Workspace staff visiting `/portal` (or `/portal?preview=<customerId>`) get
 * a full-screen read-only preview with a customer switcher, backed by the
 * staff-authorised preview endpoint.
 */
export function PortalPage() {
  const { data: session, isPending } = authClient.useSession();
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState<PortalMe | null>(null);
  const [home, setHome] = useState<PortalHome | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Staff preview state: only loaded when `?preview=` is requested or the signed-in user has no customer portal accounts.
  const [staffCustomers, setStaffCustomers] = useState<Customer[] | "none" | null>(null);
  const [previewHome, setPreviewHome] = useState<PortalHome | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const userId = session?.user?.id;
  const accounts = me?.accounts ?? [];
  const previewParam = params.get("preview");
  const wantsStaffPreview = Boolean(previewParam) || (me !== null && accounts.length === 0);

  const wanted = params.get("account");
  const account = !previewParam
    ? (accounts.find((a) => a.accessId === wanted) ?? accounts[0] ?? null)
    : null;
  const accessId = account?.accessId ?? null;

  const previewList = Array.isArray(staffCustomers) ? staffCustomers : [];
  const previewCustomer =
    wantsStaffPreview && previewList.length > 0
      ? (previewList.find((c) => c.id === previewParam) ?? previewList[0] ?? null)
      : null;

  // A customer in their portal (or staff previewing one) is inside all three layers.
  useAmbient(account || previewCustomer ? 3 : 1);

  const loadMe = useCallback(async () => {
    setError(null);
    const res = await fetchPortalMe();
    if (res.ok) setMe(res.data);
    else setError(res.error);
  }, []);

  useEffect(() => {
    if (userId) void loadMe();
  }, [userId, loadMe]);

  useEffect(() => {
    if (!userId || !wantsStaffPreview || staffCustomers !== null) return;
    let cancelled = false;
    void listCustomers().then((res) => {
      if (cancelled) return;
      if (!res.ok || res.data.customers.length === 0) {
        setStaffCustomers("none");
        return;
      }
      const active = res.data.customers.filter((c) => c.status !== "archived");
      setStaffCustomers(active.length > 0 ? active : res.data.customers);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, wantsStaffPreview, staffCustomers]);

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

  // Keep the live client portal in sync (10s background poll + instant refresh on tab focus).
  useEffect(() => {
    if (!accessId) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadHome();
    };
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [accessId, loadHome]);

  const previewCustomerId = previewCustomer?.id ?? null;
  const loadPreview = useCallback(async () => {
    if (!previewCustomerId) return;
    setPreviewError(null);
    const res = await previewPortal(previewCustomerId);
    if (res.ok) setPreviewHome(res.data.home);
    else setPreviewError(res.error);
  }, [previewCustomerId]);

  useEffect(() => {
    setPreviewHome(null);
    void loadPreview();
  }, [loadPreview]);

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

  if (wantsStaffPreview && staffCustomers === null) {
    return <Splash>Loading…</Splash>;
  }

  if (previewCustomer) {
    return (
      <div className="portal">
        <header className="portal__bar portal__bar--preview">
          <div className="portal__brand">
            <span className="tavelle-mark" aria-hidden="true" />
            <span className="portal__business">Tavelle</span>
            <span className="tag">Preview</span>
          </div>
          <div className="portal__account portal__account--preview">
            <label className="portal__switch">
              <span className="portal__switch-label">Customer</span>
              <select
                className="select-inline"
                value={previewCustomer.id}
                onChange={(e) => setParams({ preview: e.target.value }, { replace: true })}
              >
                {previewList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="portal__preview-actions">
              <Link className="btn btn--ghost btn--sm" to={`/app/customers/${previewCustomer.id}`}>
                Record
              </Link>
              <Link className="btn btn--primary btn--sm" to="/app">
                Workspace
              </Link>
            </div>
          </div>
        </header>
        <main className="portal__main">
          <PageArrive key={previewCustomer.id}>
            {previewError && (
              <div className="frame">
                <div className="frame__state">
                  <p>Couldn’t load the preview for {previewCustomer.name}. {previewError}</p>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void loadPreview()}
                  >
                    Try again
                  </button>
                </div>
              </div>
            )}
            {!previewHome && !previewError && (
              <div className="frame">
                <div className="frame__state">
                  <span className="skeleton" style={{ width: "40%" }} />
                </div>
              </div>
            )}
            {previewHome && (
              <PortalHomeView
                home={previewHome}
                screen={screen}
                onScreen={showScreen}
              />
            )}
          </PageArrive>
        </main>
        <PortalBottomNav home={previewHome} current={screen} onSelect={showScreen} />
      </div>
    );
  }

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
      <PortalBottomNav home={home} current={screen} onSelect={showScreen} />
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
