import { lazy, Suspense, type ComponentType } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { SignInPage } from "./pages/SignInPage";
import { SignUpPage } from "./pages/SignUpPage";
import { AcceptInvitePage } from "./pages/AcceptInvitePage";
import { AppLayout, BusinessGate, ModuleGate } from "./app/AppLayout";
import { Ambient } from "./shell/Ambient";
import { useSlidingLine } from "./shell/useSlidingLine";
import { Splash } from "./shell/Splash";

function lazyNamed<T extends Record<string, unknown>, K extends keyof T>(
  loader: () => Promise<T>,
  name: K,
) {
  return lazy(async () => ({ default: (await loader())[name] as ComponentType }));
}

const PublicQuotePage = lazyNamed(() => import("./pages/PublicQuotePage"), "PublicQuotePage");
const PublicAgreementPage = lazyNamed(() => import("./pages/PublicAgreementPage"), "PublicAgreementPage");
const PortalPage = lazyNamed(() => import("./app/PortalPages"), "PortalPage");
const PortalAcceptPage = lazyNamed(() => import("./app/PortalPages"), "PortalAcceptPage");

const loadOverview = () => import("./app/OverviewPage");
const loadCustomers = () => import("./app/CustomersPage");
const loadCustomerDetail = () => import("./app/CustomerDetailPage");
const loadSales = () => import("./app/SalesPages");
const loadTasks = () => import("./app/TasksPages");
const loadCalendar = () => import("./app/CalendarPages");
const loadPublishing = () => import("./app/PublishingPages");
const loadRepairCapture = () => import("./pages/RepairCapturePage");
const loadWebsite = () => import("./app/WebsiteObservabilityPage");
const loadSettings = () => import("./app/SettingsPage");

let workspacePreloaded = false;

/** Warm primary workspace chunks on idle so dock navigation feels instantaneous. */
export function preloadWorkspaceRoutes() {
  if (workspacePreloaded) return;
  workspacePreloaded = true;
  void Promise.allSettled([
    loadOverview(),
    loadCustomers(),
    loadCustomerDetail(),
    loadPublishing(),
    loadRepairCapture(),
    loadTasks(),
    loadCalendar(),
    loadSales(),
    loadSettings(),
  ]);
}

const OverviewPage = lazyNamed(loadOverview, "OverviewPage");
const CustomersPage = lazyNamed(loadCustomers, "CustomersPage");
const CustomerDetailPage = lazyNamed(loadCustomerDetail, "CustomerDetailPage");
const PipelinePage = lazyNamed(loadSales, "PipelinePage");
const ProjectsPage = lazyNamed(() => import("./app/ProjectsPages"), "ProjectsPage");
const TasksPage = lazyNamed(loadTasks, "TasksPage");
const CalendarPage = lazyNamed(loadCalendar, "CalendarPage");
const PagesPage = lazyNamed(() => import("./app/PagesPages"), "PagesPage");
const PageEditor = lazy(() => import("./app/PageEditor"));
const DocumentsPage = lazyNamed(() => import("./app/DocumentsPages"), "DocumentsPage");
const FinancePage = lazyNamed(() => import("./app/FinancePages"), "FinancePage");
const PublishingPage = lazyNamed(loadPublishing, "PublishingPage");
const WebsiteObservabilityPage = lazyNamed(loadWebsite, "WebsiteObservabilityPage");
const RepairCapturePage = lazyNamed(loadRepairCapture, "RepairCapturePage");
const SettingsPage = lazyNamed(loadSettings, "SettingsPage");
const OrgBusinessPage = lazyNamed(loadSettings, "OrgBusinessPage");
const PlatformPage = lazyNamed(loadSettings, "PlatformPage");
const OrgOverviewPage = lazyNamed(() => import("./app/OrgPages"), "OrgOverviewPage");
const OrgBusinessesPage = lazyNamed(() => import("./app/OrgPages"), "OrgBusinessesPage");
const OrgPeoplePage = lazyNamed(() => import("./app/OrgPages"), "OrgPeoplePage");
const CommandCentrePage = lazyNamed(() => import("./app/command/CommandCentrePage"), "CommandCentrePage");

function RouteLoad({ full = false }: { full?: boolean }) {
  if (full) return <Splash>Loading…</Splash>;
  return <div className="route-load" aria-hidden="true" />;
}

export function App() {
  useSlidingLine();
  return (
    <BrowserRouter>
      <Ambient />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route
          path="/quote/:token"
          element={
            <Suspense fallback={<RouteLoad full />}>
              <PublicQuotePage />
            </Suspense>
          }
        />
        <Route
          path="/sign/:token"
          element={
            <Suspense fallback={<RouteLoad full />}>
              <PublicAgreementPage />
            </Suspense>
          }
        />
        {/* Customer-facing portal: isolated bundle from the staff workspace */}
        <Route
          path="/portal"
          element={
            <Suspense fallback={<RouteLoad full />}>
              <PortalPage />
            </Suspense>
          }
        />
        <Route
          path="/portal/accept"
          element={
            <Suspense fallback={<RouteLoad full />}>
              <PortalAcceptPage />
            </Suspense>
          }
        />
        <Route path="/app" element={<AppLayout />}>
          {/* Organisation management */}
          <Route path="org" element={<Suspense fallback={<RouteLoad />}><OrgOverviewPage /></Suspense>} />
          <Route path="org/command" element={<Suspense fallback={<RouteLoad />}><CommandCentrePage /></Suspense>} />
          <Route path="org/businesses" element={<Suspense fallback={<RouteLoad />}><OrgBusinessesPage /></Suspense>} />
          <Route path="org/businesses/:id" element={<Suspense fallback={<RouteLoad />}><OrgBusinessPage /></Suspense>} />
          <Route path="org/people" element={<Suspense fallback={<RouteLoad />}><OrgPeoplePage /></Suspense>} />
          {/* Platform administration */}
          <Route path="platform" element={<Suspense fallback={<RouteLoad />}><PlatformPage /></Suspense>} />
          {/* Business workspace */}
          <Route element={<BusinessGate />}>
            <Route index element={<Suspense fallback={<RouteLoad />}><OverviewPage /></Suspense>} />
            <Route element={<ModuleGate module="crm" name="Customers" />}>
              <Route path="customers" element={<Suspense fallback={<RouteLoad />}><CustomersPage /></Suspense>} />
              <Route path="customers/:id" element={<Suspense fallback={<RouteLoad />}><CustomerDetailPage /></Suspense>} />
              <Route path="website" element={<Suspense fallback={<RouteLoad />}><WebsiteObservabilityPage /></Suspense>} />
              <Route element={<ModuleGate module="sales" name="Sales pipeline" />}>
                <Route path="pipeline" element={<Suspense fallback={<RouteLoad />}><PipelinePage /></Suspense>} />
              </Route>
              <Route element={<ModuleGate module="projects" name="Projects" />}>
                <Route path="projects" element={<Suspense fallback={<RouteLoad />}><ProjectsPage /></Suspense>} />
              </Route>
            </Route>
            <Route element={<ModuleGate module="tasks" name="Tasks" />}>
              <Route path="tasks" element={<Suspense fallback={<RouteLoad />}><TasksPage /></Suspense>} />
            </Route>
            <Route element={<ModuleGate module="calendar" name="Calendar" />}>
              <Route path="calendar" element={<Suspense fallback={<RouteLoad />}><CalendarPage /></Suspense>} />
            </Route>
            <Route element={<ModuleGate module="pages" name="Pages" />}>
              <Route path="pages" element={<Suspense fallback={<RouteLoad />}><PagesPage /></Suspense>} />
              <Route
                path="pages/:id"
                element={
                  <Suspense fallback={<RouteLoad />}>
                    <PageEditor />
                  </Suspense>
                }
              />
            </Route>
            <Route element={<ModuleGate module="documents" name="Documents" />}>
              <Route path="documents" element={<Suspense fallback={<RouteLoad />}><DocumentsPage /></Suspense>} />
            </Route>
            <Route element={<ModuleGate module="publishing" name="Repairs & publishing" />}>
              <Route path="publishing" element={<Suspense fallback={<RouteLoad />}><PublishingPage /></Suspense>} />
            </Route>
            <Route element={<ModuleGate module="financials" name="Finances" />}>
              <Route path="finance" element={<Suspense fallback={<RouteLoad />}><FinancePage /></Suspense>} />
            </Route>
            <Route path="settings" element={<Suspense fallback={<RouteLoad />}><SettingsPage /></Suspense>} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Route>
        <Route path="/capture" element={<AppLayout />}>
          <Route element={<BusinessGate />}>
            <Route element={<ModuleGate module="publishing" name="Content" />}>
              <Route index element={<Suspense fallback={<RouteLoad />}><RepairCapturePage /></Suspense>} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
