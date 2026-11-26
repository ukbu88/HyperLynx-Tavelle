import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router-dom";
import type { MeResponse } from "@tavelle/contracts";
import { authClient } from "../lib/auth-client";
import {
  fetchMe,
  seedHyperlynx,
  switchBusiness as apiSwitchBusiness,
  switchOrg as apiSwitchOrg,
} from "../lib/api";
import { Icon, monogram, type IconName } from "./ui";
import "./app.css";

type Business = MeResponse["businesses"][number];
type Membership = MeResponse["memberships"][number];

export type Workspace = {
  me: MeResponse;
  activeOrg: Membership;
  activeBusiness: Business;
  refreshMe: () => Promise<void>;
  notify: (message: string, tone?: "ok" | "error") => void;
};

export function useWorkspace() {
  return useOutletContext<Workspace>();
}

const NAV: Array<{ to: string; label: string; icon: IconName; end?: boolean }> = [
  { to: "/app", label: "Overview", icon: "overview", end: true },
  { to: "/app/customers", label: "Customers", icon: "customers" },
  { to: "/app/settings", label: "Settings", icon: "settings" },
];

type Toast = { id: number; message: string; tone: "ok" | "error" };

export function AppLayout() {
  const { data: session, isPending } = authClient.useSession();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [seeding, setSeeding] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  const refreshMe = useCallback(async () => {
    const res = await fetchMe();
    if (res.ok) {
      setMe(res.data);
      setLoadError(null);
    } else {
      setLoadError(res.error);
    }
  }, []);

  const notify = useCallback(
    (message: string, tone: "ok" | "error" = "ok") => {
      setToast({ id: Date.now(), message, tone });
    },
    [],
  );

  useEffect(() => {
    if (userId) void refreshMe();
  }, [userId, refreshMe]);

  // Close the mobile nav and switcher whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
    setSwitcherOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.tone === "error" ? 6000 : 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!switcherOpen && !navOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setSwitcherOpen(false);
      setNavOpen(false);
    }
    function onPointer(e: PointerEvent) {
      if (!switcherRef.current?.contains(e.target as Node)) setSwitcherOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [switcherOpen, navOpen]);

  const activeOrg = useMemo(
    () => me?.memberships.find((m) => m.orgId === me.activeOrgId) ?? null,
    [me],
  );
  const activeBusiness = useMemo(
    () => me?.businesses.find((b) => b.id === me.activeBusinessId) ?? null,
    [me],
  );

  if (isPending) return <Splash>Loading your workspace…</Splash>;
  if (!session?.user) return <Navigate to="/sign-in" replace />;

  if (loadError && !me) {
    return (
      <Splash>
        <p>Your workspace didn’t load. {loadError}</p>
        <button type="button" className="btn btn--primary" onClick={() => void refreshMe()}>
          Try again
        </button>
      </Splash>
    );
  }
  if (!me) return <Splash>Loading your workspace…</Splash>;

  async function onSeed() {
    setSeeding(true);
    const res = await seedHyperlynx();
    setSeeding(false);
    if (!res.ok) {
      notify(`HyperLynx wasn’t set up. ${res.error}`, "error");
      return;
    }
    await refreshMe();
  }

  if (!activeOrg || !activeBusiness) {
    return (
      <>
        <Splash>
          <h1 className="splash__title">
            {activeOrg ? "Add your first business" : "You’re not in an organisation yet"}
          </h1>
          <p>
            {activeOrg
              ? `${activeOrg.displayName ?? activeOrg.orgName} has no businesses to work in yet.`
              : "Tavelle is invite-only. Open the invite link you were sent to join your team."}
          </p>
          <div className="splash__actions">
            {me.isPlatformAdmin && (
              <button
                type="button"
                className="btn btn--primary"
                disabled={seeding}
                onClick={() => void onSeed()}
              >
                {seeding ? "Setting up…" : "Set up HyperLynx"}
              </button>
            )}
            {!activeOrg && (
              <Link className="btn btn--ghost" to="/accept-invite">
                Accept an invite
              </Link>
            )}
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void authClient.signOut()}
            >
              Sign out
            </button>
          </div>
        </Splash>
        <ToastRegion toast={toast} />
      </>
    );
  }

  async function onSwitchBusiness(business: Business) {
    setSwitcherOpen(false);
    if (business.id === me?.activeBusinessId) return;
    const res = await apiSwitchBusiness(business.id);
    if (!res.ok) {
      notify(`Couldn’t switch to ${business.name}. ${res.error}`, "error");
      return;
    }
    await refreshMe();
    setNavOpen(false);
    // A record open in one business does not exist in the other.
    if (/^\/app\/customers\/.+/.test(location.pathname)) navigate("/app/customers");
    notify(`Now working in ${business.name}`);
  }

  async function onSwitchOrg(membership: Membership) {
    setSwitcherOpen(false);
    if (membership.orgId === me?.activeOrgId) return;
    const res = await apiSwitchOrg(membership.orgId);
    if (!res.ok) {
      notify(`Couldn’t switch organisation. ${res.error}`, "error");
      return;
    }
    await refreshMe();
    navigate("/app");
  }

  const orgName = activeOrg.displayName ?? activeOrg.orgName;
  const workspace: Workspace = { me, activeOrg, activeBusiness, refreshMe, notify };

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="topbar">
        <button
          type="button"
          className="icon-btn"
          aria-label="Open menu"
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          onClick={() => setNavOpen(true)}
        >
          <Icon name="menu" />
        </button>
        <span className="plate plate--sm" aria-hidden="true">
          {monogram(activeBusiness.name)}
        </span>
        <span className="topbar__name">{activeBusiness.name}</span>
      </header>

      {navOpen && (
        <button
          type="button"
          className="scrim"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setNavOpen(false)}
        />
      )}

      <aside
        id="app-sidebar"
        className={navOpen ? "sidebar sidebar--open" : "sidebar"}
        aria-label="Workspace"
      >
        <div className="sidebar__top">
          <div className="switcher" ref={switcherRef}>
            <button
              type="button"
              className="switcher__button"
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              onClick={() => setSwitcherOpen((v) => !v)}
            >
              <span className="plate" aria-hidden="true">
                {monogram(activeBusiness.name)}
              </span>
              <span className="switcher__text">
                <span className="switcher__name">{activeBusiness.name}</span>
                <span className="switcher__org">{orgName}</span>
              </span>
              <Icon name="chevronDown" className="switcher__chev" />
            </button>
            {switcherOpen && (
              <div className="switcher__menu" role="menu" aria-label="Switch business">
                <p className="switcher__group">Businesses in {orgName}</p>
                {me.businesses.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={b.id === activeBusiness.id}
                    className="switcher__item"
                    onClick={() => void onSwitchBusiness(b)}
                  >
                    <span className="plate plate--sm" aria-hidden="true">
                      {monogram(b.name)}
                    </span>
                    <span className="switcher__item-name">{b.name}</span>
                    {b.id === activeBusiness.id && <Icon name="check" />}
                  </button>
                ))}
                {me.memberships.length > 1 && (
                  <>
                    <p className="switcher__group">Organisations</p>
                    {me.memberships.map((m) => (
                      <button
                        key={m.orgId}
                        type="button"
                        role="menuitemradio"
                        aria-checked={m.orgId === activeOrg.orgId}
                        className="switcher__item"
                        onClick={() => void onSwitchOrg(m)}
                      >
                        <span className="switcher__item-name">
                          {m.displayName ?? m.orgName}
                        </span>
                        {m.orgId === activeOrg.orgId && <Icon name="check" />}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-btn sidebar__close"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>

        <nav className="sidenav" aria-label="Main">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                isActive ? "sidenav__link sidenav__link--active" : "sidenav__link"
              }
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar__foot">
          <span className="sidebar__user" title={me.user.email}>
            {me.user.email}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void authClient.signOut()}
          >
            <Icon name="signOut" />
          </button>
        </div>
      </aside>

      <main id="main" className="page" key={activeBusiness.id}>
        <Outlet context={workspace} />
      </main>

      <ToastRegion toast={toast} />
    </div>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return (
    <div className="splash">
      <div className="splash__inner">
        <span className="splash__brand">
          <span className="shell-header__mark" aria-hidden="true" />
          Tavelle
        </span>
        {children}
      </div>
    </div>
  );
}

function ToastRegion({ toast }: { toast: Toast | null }) {
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className={`toast toast--${toast.tone}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
