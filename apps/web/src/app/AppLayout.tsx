import {
  lazy,
  Suspense,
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
import type { IntelligenceUiAction, MeResponse, UiContextSnapshot } from "@tavelle/contracts";

const IntelligenceDrawer = lazy(() =>
  import("./IntelligenceDrawer").then((m) => ({ default: m.IntelligenceDrawer })),
);
import { authClient } from "../lib/auth-client";
import {
  fetchMe,
  fetchPortalMe,
  seedHyperlynx,
  switchBusiness as apiSwitchBusiness,
  switchOrg as apiSwitchOrg,
} from "../lib/api";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";
import { PageArrive } from "../shell/PageArrive";
import { focusElementByRecord, StagedDraftSlideOver } from "./IntelligenceStage";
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

function navFor(env: Env, business: Business | null, canManage: boolean): NavItem[] {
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
    ...(business?.modules.includes("tasks")
      ? [{ to: "/app/tasks", label: "Tasks", icon: "tasks" as const }]
      : []),
    ...(business?.modules.includes("calendar")
      ? [{ to: "/app/calendar", label: "Calendar", icon: "calendar" as const }]
      : []),
    ...(business?.modules.includes("crm")
      ? [{ to: "/app/customers", label: "Customers", icon: "customers" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("sales")
      ? [{ to: "/app/pipeline", label: "Pipeline", icon: "pipeline" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("projects")
      ? [{ to: "/app/projects", label: "Projects", icon: "projects" as const }]
      : []),
    ...(business?.modules.includes("pages")
      ? [{ to: "/app/pages", label: "Pages", icon: "page" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("documents")
      ? [{ to: "/app/documents", label: "Documents", icon: "documents" as const }]
      : []),
    ...(business?.modules.includes("publishing")
      ? [{ to: "/app/publishing", label: "Repairs & Content", icon: "camera" as const }]
      : []),
    // Money is for owners and admins only.
    ...(canManage && business?.modules.includes("financials")
      ? [{ to: "/app/finance", label: "Finances", icon: "finance" as const }]
      : []),
    { to: "/app/settings", label: "Settings", icon: "settings" },
  ];
}

type Toast = { id: number; message: string; tone: "ok" | "error" };

function isDesktopViewport() {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

function readDockedPref(businessId: string): boolean {
  try {
    return window.localStorage.getItem(`tavelle:intel:docked:${businessId}`) === "1";
  } catch {
    return false;
  }
}

function writeDockedPref(businessId: string, open: boolean) {
  try {
    window.localStorage.setItem(`tavelle:intel:docked:${businessId}`, open ? "1" : "0");
  } catch {
    // Ignore storage failures.
  }
}

export function AppLayout() {
  const { data: session, isPending } = authClient.useSession();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [intelMounted, setIntelMounted] = useState(false);
  // One menu in the bar is open at a time: the workspace switcher, New, or the account.
  const [menu, setMenu] = useState<"switcher" | "new" | "account" | null>(null);
  const switcherOpen = menu === "switcher";
  const setSwitcherOpen = (open: boolean) => setMenu(open ? "switcher" : null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [isCustomer, setIsCustomer] = useState(false);
  const [focusedRecord, setFocusedRecord] = useState<string | null>(null);
  const focusCleanupRef = useRef<(() => void) | null>(null);
  const [stagedDraft, setStagedDraft] = useState<Extract<
    IntelligenceUiAction,
    { type: "stage_draft" }
  > | null>(null);

  useEffect(() => {
    return () => {
      focusCleanupRef.current?.();
    };
  }, []);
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
  const barRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  // The background shows only the levels you are inside: organisation, then
  // business, then the customer whose record is open.
  const customerOpen = /^\/app\/customers\/[^/?#]+/.test(location.pathname);
  const inBusiness = envFor(location.pathname) === "business" && Boolean(me?.activeBusinessId);
  useAmbient(inBusiness ? (customerOpen ? 3 : 2) : 1);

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

  // Close the mobile nav and any open menu whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
    setMenu(null);
  }, [location.pathname, location.search]);

  // ⌘K / Ctrl+K opens or closes Tavelle Intelligence anywhere in the workspace.
  useEffect(() => {
    function onShortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIntelOpen((v) => {
          const next = !v;
          if (next) setIntelMounted(true);
          if (me?.activeBusinessId && isDesktopViewport()) {
            writeDockedPref(me.activeBusinessId, next);
          }
          return next;
        });
      }
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [me?.activeBusinessId]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.tone === "error" ? 6000 : 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!menu && !navOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setMenu(null);
      setNavOpen(false);
    }
    function onPointer(e: PointerEvent) {
      const target = e.target as Element;
      // A click in the bar but outside the open menu's own wrapper also closes it.
      if (!barRef.current?.contains(target) || !target.closest("[data-menu]")) setMenu(null);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [menu, navOpen]);

  const activeOrg = useMemo(
    () => me?.memberships.find((m) => m.orgId === me.activeOrgId) ?? null,
    [me],
  );
  const activeBusiness = useMemo(
    () => me?.businesses.find((b) => b.id === me.activeBusinessId) ?? null,
    [me],
  );
  const activeBusinessId = activeBusiness?.id ?? null;

  const updateIntelOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setIntelOpen((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        if (resolved) setIntelMounted(true);
        if (activeBusinessId && isDesktopViewport()) {
          writeDockedPref(activeBusinessId, resolved);
        }
        return resolved;
      });
    },
    [activeBusinessId],
  );

  // Restore desktop docked sidecar state when the active business loads or switches.
  useEffect(() => {
    if (!activeBusinessId) {
      setIntelOpen(false);
      return;
    }
    const shouldDock = isDesktopViewport() && readDockedPref(activeBusinessId);
    setIntelOpen(shouldDock);
    if (shouldDock) setIntelMounted(true);
  }, [activeBusinessId]);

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
  const nav = navFor(env, activeBusiness, canManage);
  const here =
    env === "org"
      ? { name: orgName, sub: "Organisation" }
      : env === "platform"
        ? { name: "Tavelle", sub: "Platform administration" }
        : { name: activeBusiness?.name ?? orgName, sub: orgName };

  // What can be started from anywhere, limited to what this business has switched on.
  const openCustomer = /^\/app\/customers\/([^/?#]+)/.exec(location.pathname)?.[1];
  const forCustomer = openCustomer ? `&customer=${encodeURIComponent(openCustomer)}` : "";
  const modules = env === "business" ? (activeBusiness?.modules ?? []) : [];
  const newItems = [
    ...(modules.includes("tasks") ? [{ label: "New task", to: `/app/tasks?new=1${forCustomer}` }] : []),
    ...(modules.includes("calendar") ? [{ label: "New event", to: `/app/calendar?new=1${forCustomer}` }] : []),
    ...(modules.includes("pages") ? [{ label: "New page", to: `/app/pages?new=1${forCustomer}` }] : []),
    ...(modules.includes("crm") && modules.includes("documents")
      ? [{ label: "Upload files", to: `/app/documents?upload=1${forCustomer}` }]
      : []),
  ];
  newItems.push(...(modules.includes("crm")
    ? [
        { label: "New lead", to: "/app/customers?new=lead" },
        { label: "New customer", to: "/app/customers?new=1" },
        ...(modules.includes("sales")
          ? [{ label: "New opportunity", to: `/app/pipeline?new=1${forCustomer}` }]
          : []),
        ...(modules.includes("projects")
          ? [{ label: "New project", to: `/app/projects?new=1${forCustomer}` }]
          : []),
      ]
    : []));
  if (canManage && modules.includes("financials")) {
    newItems.push({ label: "New money entry", to: "/app/finance?new=1" });
  }
  const area = env === "org" ? "Organisation" : env === "platform" ? "Platform" : null;
  const initials = monogram(me.user.name || me.user.email);

  return (
    <div className={activeBusiness && intelOpen ? "app app--intel" : "app"} data-env={env}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="appbar" ref={barRef}>
        {/* The HyperLynx menu frost: four blurs, each stronger and shorter, fading out below the bar. */}
        <div className="appbar__veil" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="appbar__inner">
          <button
            type="button"
            className="icon-btn appbar__menu"
            aria-label="Open menu"
            aria-expanded={navOpen}
            aria-controls="app-drawer"
            onClick={() => setNavOpen(true)}
          >
            <Icon name="menu" />
          </button>

          <Link className="appbar__mark" to="/app" aria-label="Tavelle, go to the overview">
            <span className="tavelle-mark" aria-hidden="true" />
          </Link>

          <div className="switcher" data-menu>
            <button
              type="button"
              className="switcher__button"
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              onClick={() => setSwitcherOpen(!switcherOpen)}
            >
              <span className="switcher__name">{here.name}</span>
              {area && <span className="tag switcher__area">{area}</span>}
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
                    setMenu(null);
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
                      setMenu(null);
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

          <nav className="topnav" aria-label="Main">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  isActive ? "topnav__link topnav__link--active" : "topnav__link"
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="appbar__end">
            {activeBusiness && (
              <button
                type="button"
                className={
                  intelOpen
                    ? "btn btn--ghost appbar__ask appbar__ask--active"
                    : "btn btn--ghost appbar__ask"
                }
                aria-label="Toggle Tavelle Intelligence (⌘K)"
                aria-pressed={intelOpen}
                title="Tavelle Intelligence (⌘K)"
                onClick={() => updateIntelOpen((v) => !v)}
              >
                <Icon name="spark" />
                <span className="appbar__ask-label">Ask</span>
                <kbd className="appbar__kbd">⌘K</kbd>
              </button>
            )}
            {newItems.length > 0 && (
              <div className="barmenu" data-menu>
                <button
                  type="button"
                  className="btn btn--primary appbar__new"
                  aria-haspopup="menu"
                  aria-expanded={menu === "new"}
                  aria-label="New"
                  onClick={() => setMenu(menu === "new" ? null : "new")}
                >
                  <Icon name="plus" />
                  <span className="appbar__new-label">New</span>
                </button>
                {menu === "new" && (
                  <div className="switcher__menu barmenu__menu" role="menu" aria-label="New">
                    {newItems.map((item) => (
                      <button
                        key={item.to}
                        type="button"
                        role="menuitem"
                        className="switcher__item"
                        onClick={() => {
                          setMenu(null);
                          navigate(item.to);
                        }}
                      >
                        <span className="switcher__item-name">{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="barmenu appbar__account" data-menu>
              <button
                type="button"
                className="avatar"
                aria-haspopup="menu"
                aria-expanded={menu === "account"}
                aria-label={`Account: ${me.user.email}`}
                onClick={() => setMenu(menu === "account" ? null : "account")}
              >
                {initials}
              </button>
              {menu === "account" && (
                <div className="switcher__menu barmenu__menu" role="menu" aria-label="Account">
                  <p className="barmenu__who" title={me.user.email}>
                    {me.user.email}
                  </p>
                  {activeBusiness?.modules.includes("portal") && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/portal");
                      }}
                    >
                      <Icon name="customers" />
                      <span className="switcher__item-name">Client portal preview</span>
                    </button>
                  )}
                  {me.isPlatformAdmin && env !== "platform" && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/app/platform");
                      }}
                    >
                      <Icon name="shield" />
                      <span className="switcher__item-name">Platform admin</span>
                    </button>
                  )}
                  {env === "platform" && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/app/org");
                      }}
                    >
                      <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
                      <span className="switcher__item-name">Back to {orgName}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="switcher__item"
                    onClick={() => void authClient.signOut()}
                  >
                    <Icon name="signOut" />
                    <span className="switcher__item-name">Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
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

      {/* On a phone the page links live in a slide-out menu. */}
      <aside
        id="app-drawer"
        className={navOpen ? "drawer drawer--open" : "drawer"}
        aria-label="Menu"
      >
        <div className="drawer__top">
          <span className="tavelle-mark" aria-hidden="true" />
          <span className="drawer__name">{here.name}</span>
          <button
            type="button"
            className="icon-btn"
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

        {activeBusiness?.modules.includes("portal") && (
          <Link className="sidenav__link drawer__platform" to="/portal">
            <Icon name="customers" />
            Client portal preview
          </Link>
        )}
        {me.isPlatformAdmin && env !== "platform" && (
          <Link className="sidenav__link drawer__platform" to="/app/platform">
            <Icon name="shield" />
            Platform admin
          </Link>
        )}
        {env === "platform" && (
          <Link className="sidenav__link drawer__platform" to="/app/org">
            <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
            Back to {orgName}
          </Link>
        )}

        <div className="drawer__foot">
          <span className="drawer__user" title={me.user.email}>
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

      {/* Mobile browser quick nav: sits cleanly under the top bar so iOS Safari's bottom search bar never covers buttons. */}
      {nav.length > 0 && (
        <nav className="mnav" aria-label="Workspace sections">
          {nav.slice(0, 4).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                isActive ? "mnav__item mnav__item--active" : "mnav__item"
              }
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
          {nav.length > 4 && (
            <button
              type="button"
              className={navOpen ? "mnav__item mnav__item--active" : "mnav__item"}
              aria-expanded={navOpen}
              aria-controls="app-drawer"
              onClick={() => setNavOpen((v) => !v)}
            >
              <Icon name="menu" />
              <span>More</span>
            </button>
          )}
        </nav>
      )}

      <main id="main" className="page" key={`${env}:${activeBusiness?.id ?? "none"}`}>
        {/* Each page settles cleanly without hiding behind a loading wait. */}
        <PageArrive key={location.pathname}>
          <Outlet context={workspace} />
        </PageArrive>
      </main>

      {/* Phone thumb bar: the top daily hubs plus More to open the full drawer. */}
      {nav.length > 0 && (
        <nav className="bnav" aria-label="Quick navigation">
          {nav.slice(0, 4).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                isActive ? "bnav__item bnav__item--active" : "bnav__item"
              }
            >
              <Icon name={item.icon} />
              <span className="bnav__label">{item.label}</span>
            </NavLink>
          ))}
          {nav.length > 4 && (
            <button
              type="button"
              className={navOpen ? "bnav__item bnav__item--active" : "bnav__item"}
              aria-expanded={navOpen}
              aria-controls="app-drawer"
              onClick={() => setNavOpen((v) => !v)}
            >
              <Icon name="menu" />
              <span className="bnav__label">More</span>
            </button>
          )}
        </nav>
      )}

      <ToastRegion toast={toast} />
      <StagedDraftSlideOver
        draft={stagedDraft}
        onClose={() => setStagedDraft(null)}
        onSaved={(msg) => notify(msg)}
      />

      {activeBusiness && intelMounted && (
        <Suspense fallback={null}>
          <IntelligenceDrawer
            key={activeBusiness.id}
            open={intelOpen}
            onClose={() => updateIntelOpen(false)}
            businessId={activeBusiness.id}
            businessName={activeBusiness.name}
            uiContext={
              {
                pathname: location.pathname,
                search: location.search,
                env,
                activeTab: new URLSearchParams(location.search).get("tab") ?? undefined,
                ...(focusedRecord ? { focusedRecord } : {}),
              } satisfies UiContextSnapshot
            }
            onExecuteUiActions={async (actions: IntelligenceUiAction[]) => {
              for (const act of actions) {
                if (act.type === "navigate") {
                  navigate(act.to);
                } else if (act.type === "preview_portal") {
                  navigate(`/portal?preview=${encodeURIComponent(act.customerId)}`);
                } else if (act.type === "switch_business") {
                  await openBusiness(act.businessId);
                } else if (act.type === "focus_record") {
                  if (act.to && `${location.pathname}${location.search}` !== act.to) {
                    navigate(act.to);
                  }
                  focusCleanupRef.current?.();
                  focusCleanupRef.current = focusElementByRecord(act.kind, act.id);
                  setFocusedRecord(`${act.kind}:${act.id}`);
                } else if (act.type === "stage_draft") {
                  setStagedDraft(act);
                }
              }
            }}
          />
        </Suspense>
      )}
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
