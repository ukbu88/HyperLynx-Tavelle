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
  fetchPortalMe,
  seedHyperlynx,
  switchBusiness as apiSwitchBusiness,
  switchOrg as apiSwitchOrg,
} from "../lib/api";
import { useAmbient } from "../shell/Ambient";
import { Icon, monogram, type IconName } from "./ui";
import "./app.css";

type Business = MeResponse["businesses"][number];
type Membership = MeResponse["memberships"][number];

/** Organisation-level context: there may be no active business yet. */
export type OrgWorkspace = {
  me: MeResponse;
  activeOrg: Membership;
  orgName: string;
  activeBusiness: Business | null;
  /** Owner or admin: may create and configure businesses and manage people. */
  canManage: boolean;
  refreshMe: () => Promise<void>;
  /** Make a business the active one (server-verified) and refresh. */
  openBusiness: (businessId: string) => Promise<boolean>;
  notify: (message: string, tone?: "ok" | "error") => void;
};

/** Business-level context: pages under BusinessGate always have a business. */
export type Workspace = OrgWorkspace & { activeBusiness: Business };

export function useOrgWorkspace() {
  return useOutletContext<OrgWorkspace>();
}

export function useWorkspace() {
  const ctx = useOutletContext<OrgWorkspace>();
  if (!ctx.activeBusiness) {
    throw new Error("useWorkspace used outside a business route");
  }
  return ctx as Workspace;
}

/** Wraps business routes: with no active business, organisation management is the way in. */
export function BusinessGate() {
  const ctx = useOrgWorkspace();
  if (!ctx.activeBusiness) return <Navigate to="/app/org" replace />;
  return <Outlet context={ctx} />;
}

/** Wraps a module's routes: switched off means closed, with a way to turn it on. */
export function ModuleGate({ module, name }: { module: string; name: string }) {
  const ctx = useWorkspace();
  if (ctx.activeBusiness.modules.includes(module)) return <Outlet context={ctx} />;
  return (
    <div className="frame">
      <div className="frame__state">
        <p className="frame__state-title">
          {name} is turned off for {ctx.activeBusiness.name}
        </p>
        <p>
          Its records are kept.{" "}
          {ctx.canManage
            ? "Turn it back on in this business\u2019s settings."
            : "Ask an organisation admin to turn it back on."}
        </p>
        {ctx.canManage && (
          <Link className="btn btn--ghost" to="/app/settings#features">
            Open business settings
          </Link>
        )}
      </div>
    </div>
  );
}

type Env = "business" | "org" | "platform";
type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

function envFor(pathname: string): Env {
  if (pathname.startsWith("/app/org")) return "org";
  if (pathname.startsWith("/app/platform")) return "platform";
  return "business";
}

function navFor(env: Env, business: Business | null): NavItem[] {
  if (env === "org") {
    return [
      { to: "/app/org", label: "Overview", icon: "overview", end: true },
      { to: "/app/org/businesses", label: "Businesses", icon: "businesses" },
      { to: "/app/org/people", label: "People", icon: "people" },
    ];
  }
  if (env === "platform") {
    return [{ to: "/app/platform", label: "Platform tools", icon: "shield", end: true }];
  }
  return [
    { to: "/app", label: "Overview", icon: "overview", end: true },
    ...(business?.modules.includes("crm")
      ? [{ to: "/app/customers", label: "Customers", icon: "customers" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("sales")
      ? [{ to: "/app/pipeline", label: "Pipeline", icon: "pipeline" as const }]
      : []),
    { to: "/app/settings", label: "Settings", icon: "settings" },
  ];
}

type Toast = { id: number; message: string; tone: "ok" | "error" };

export function AppLayout() {
  const { data: session, isPending } = authClient.useSession();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [isCustomer, setIsCustomer] = useState(false);
  const hasNoOrg = me !== null && me.memberships.length === 0;

  // Someone with no organisation may be a customer: their place is the portal.
  useEffect(() => {
    if (!hasNoOrg) return;
    let cancelled = false;
    void fetchPortalMe().then((res) => {
      if (!cancelled && res.ok && res.data.accounts.length > 0) setIsCustomer(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hasNoOrg]);
  const switcherRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  // The background shows only the layers you are inside: organisation, then
  // business, then the customer whose record is open.
  const openCustomerId = /^\/app\/customers\/([^/?#]+)/.exec(location.pathname)?.[1] ?? null;
  const inBusiness = envFor(location.pathname) === "business" && Boolean(me?.activeBusinessId);
  useAmbient(
    inBusiness ? (openCustomerId ? 3 : 2) : 1,
    me?.activeBusinessId ?? null,
    openCustomerId,
  );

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

  if (!activeOrg && isCustomer) return <Navigate to="/portal" replace />;

  if (!activeOrg) {
    return (
      <>
        <Splash>
          <h1 className="splash__title">You’re not in an organisation yet</h1>
          <p>
            Tavelle is invite-only. Open the invite link you were sent to join your
            team.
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
            <Link className="btn btn--ghost" to="/accept-invite">
              Accept an invite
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
        <ToastRegion toast={toast} />
      </>
    );
  }

  const env = envFor(location.pathname);

  async function openBusiness(businessId: string) {
    if (businessId === me?.activeBusinessId) return true;
    const res = await apiSwitchBusiness(businessId);
    if (!res.ok) {
      notify(`Couldn’t open that business. ${res.error}`, "error");
      return false;
    }
    await refreshMe();
    return true;
  }

  async function onSwitchBusiness(business: Business) {
    setSwitcherOpen(false);
    setNavOpen(false);
    const wasActive = business.id === me?.activeBusinessId;
    if (!(await openBusiness(business.id))) return;
    // Leaving organisation management, or a record that only exists in the other business.
    if (env !== "business" || /^\/app\/customers\/.+/.test(location.pathname)) {
      navigate(env === "business" ? "/app/customers" : "/app");
    }
    if (!wasActive) notify(`Now working in ${business.name}`);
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
  const canManage = activeOrg.role === "owner" || activeOrg.role === "admin";
  const workspace: OrgWorkspace = {
    me,
    activeOrg,
    orgName,
    activeBusiness,
    canManage,
    refreshMe,
    openBusiness,
    notify,
  };
  const nav = navFor(env, activeBusiness);
  const here =
    env === "org"
      ? { name: orgName, sub: "Organisation" }
      : env === "platform"
        ? { name: "Tavelle", sub: "Platform administration" }
        : { name: activeBusiness?.name ?? orgName, sub: orgName };

  return (
    <div className="app" data-env={env}>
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
        <span className={`plate plate--sm plate--${env}`} aria-hidden="true">
          {monogram(here.name)}
        </span>
        <span className="topbar__name">{here.name}</span>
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
              <span className={`plate plate--${env}`} aria-hidden="true">
                {monogram(here.name)}
              </span>
              <span className="switcher__text">
                <span className="switcher__name">{here.name}</span>
                <span className="switcher__org">{here.sub}</span>
              </span>
              <Icon name="chevronDown" className="switcher__chev" />
            </button>
            {switcherOpen && (
              <div className="switcher__menu" role="menu" aria-label="Switch workspace">
                <p className="switcher__group">Organisation</p>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={env === "org"}
                  className="switcher__item"
                  onClick={() => {
                    setSwitcherOpen(false);
                    navigate("/app/org");
                  }}
                >
                  <span className="plate plate--sm plate--org" aria-hidden="true">
                    {monogram(orgName)}
                  </span>
                  <span className="switcher__item-name">{orgName}</span>
                  {env === "org" && <Icon name="check" />}
                </button>
                <p className="switcher__group">Businesses</p>
                {me.businesses.map((b) => {
                  const current = env === "business" && b.id === activeBusiness?.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={current}
                      className="switcher__item"
                      onClick={() => void onSwitchBusiness(b)}
                    >
                      <span className="plate plate--sm" aria-hidden="true">
                        {monogram(b.name)}
                      </span>
                      <span className="switcher__item-name">{b.name}</span>
                      {current && <Icon name="check" />}
                    </button>
                  );
                })}
                {canManage && (
                  <button
                    type="button"
                    role="menuitem"
                    className="switcher__item switcher__item--add"
                    onClick={() => {
                      setSwitcherOpen(false);
                      navigate("/app/org/businesses?new=1");
                    }}
                  >
                    <span className="plate plate--sm plate--add" aria-hidden="true">
                      <Icon name="plus" />
                    </span>
                    <span className="switcher__item-name">New business</span>
                  </button>
                )}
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
          {nav.map((item) => (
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

        {me.isPlatformAdmin && env !== "platform" && (
          <Link className="sidenav__link sidebar__platform" to="/app/platform">
            <Icon name="shield" />
            Platform admin
          </Link>
        )}
        {env === "platform" && (
          <Link className="sidenav__link sidebar__platform" to="/app/org">
            <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
            Back to {orgName}
          </Link>
        )}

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

      <main id="main" className="page" key={`${env}:${activeBusiness?.id ?? "none"}`}>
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
