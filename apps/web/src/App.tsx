import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { SignInPage } from "./pages/SignInPage";
import { SignUpPage } from "./pages/SignUpPage";
import { AcceptInvitePage } from "./pages/AcceptInvitePage";
import { AppLayout, BusinessGate, ModuleGate } from "./app/AppLayout";
import { OverviewPage } from "./app/OverviewPage";
import { CustomersPage } from "./app/CustomersPage";
import { CustomerDetailPage } from "./app/CustomerDetailPage";
import { OrgBusinessPage, PlatformPage, SettingsPage } from "./app/SettingsPage";
import { PortalAcceptPage, PortalPage } from "./app/PortalPages";
import { Ambient } from "./shell/Ambient";
import { useSlidingLine } from "./shell/useSlidingLine";
import { PipelinePage } from "./app/SalesPages";
import { ProjectsPage } from "./app/ProjectsPages";
import { FinancePage } from "./app/FinancePages";
import { TasksPage } from "./app/TasksPages";
import { CalendarPage } from "./app/CalendarPages";
import { PagesPage } from "./app/PagesPages";
import { DocumentsPage } from "./app/DocumentsPages";
import { lazy, Suspense } from "react";

const PageEditor = lazy(() => import("./app/PageEditor"));
import {
  OrgBusinessesPage,
  OrgOverviewPage,
  OrgPeoplePage,
} from "./app/OrgPages";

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
        {/* Customer-facing portal: separate from the staff workspace */}
        <Route path="/portal" element={<PortalPage />} />
        <Route path="/portal/accept" element={<PortalAcceptPage />} />
        <Route path="/app" element={<AppLayout />}>
          {/* Organisation management */}
          <Route path="org" element={<OrgOverviewPage />} />
          <Route path="org/businesses" element={<OrgBusinessesPage />} />
          <Route path="org/businesses/:id" element={<OrgBusinessPage />} />
          <Route path="org/people" element={<OrgPeoplePage />} />
          {/* Platform administration */}
          <Route path="platform" element={<PlatformPage />} />
          {/* Business workspace */}
          <Route element={<BusinessGate />}>
            <Route index element={<OverviewPage />} />
            <Route element={<ModuleGate module="crm" name="Customers" />}>
              <Route path="customers" element={<CustomersPage />} />
              <Route path="customers/:id" element={<CustomerDetailPage />} />
              <Route element={<ModuleGate module="sales" name="Sales pipeline" />}>
                <Route path="pipeline" element={<PipelinePage />} />
              </Route>
              <Route element={<ModuleGate module="projects" name="Projects" />}>
                <Route path="projects" element={<ProjectsPage />} />
              </Route>
            </Route>
            <Route element={<ModuleGate module="tasks" name="Tasks" />}>
              <Route path="tasks" element={<TasksPage />} />
            </Route>
            <Route element={<ModuleGate module="calendar" name="Calendar" />}>
              <Route path="calendar" element={<CalendarPage />} />
            </Route>
            <Route element={<ModuleGate module="pages" name="Pages" />}>
              <Route path="pages" element={<PagesPage />} />
              <Route
                path="pages/:id"
                element={
                  <Suspense fallback={<span className="skeleton" style={{ width: "40%" }} />}>
                    <PageEditor />
                  </Suspense>
                }
              />
            </Route>
            <Route element={<ModuleGate module="documents" name="Documents" />}>
              <Route path="documents" element={<DocumentsPage />} />
            </Route>
            <Route element={<ModuleGate module="financials" name="Finances" />}>
              <Route path="finance" element={<FinancePage />} />
            </Route>
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
