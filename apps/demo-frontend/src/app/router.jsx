import { Navigate, createBrowserRouter } from "react-router-dom";
import { AppProviders } from "./providers";
import { AuthLayout } from "../components/layout/AuthLayout";
import { ConsoleLayout } from "../components/layout/ConsoleLayout";
import { ProjectLayout } from "../components/layout/ProjectLayout";
import { ProtectedRoute, PublicOnlyRoute } from "../components/layout/RouteGuards";
import { ApiKeysPage } from "../pages/ApiKeysPage";
import { ApiPlaygroundPage } from "../pages/ApiPlaygroundPage";
import { AuthenticationPage } from "../pages/AuthenticationPage";
import { DashboardPage } from "../pages/DashboardPage";
import { DatabaseExplorerPage } from "../pages/DatabaseExplorerPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { ProjectOverviewPage } from "../pages/ProjectOverviewPage";
import { ProjectsPage } from "../pages/ProjectsPage";
import { RealtimePlaygroundPage } from "../pages/RealtimePlaygroundPage";
import { SdkDemoPage } from "../pages/SdkDemoPage";
import { SecurityRulesPage } from "../pages/SecurityRulesPage";
import { SignInPage } from "../pages/SignInPage";
import { SignUpPage } from "../pages/SignUpPage";
import { UsagePage } from "../pages/UsagePage";
import { ProjectProvider } from "../features/projects/ProjectProvider";

export const router = createBrowserRouter([
  {
    element: (
      <AppProviders>
        <AuthLayout />
      </AppProviders>
    ),
    children: [
      {
        path: "signin",
        element: (
          <PublicOnlyRoute>
            <SignInPage />
          </PublicOnlyRoute>
        ),
      },
      {
        path: "signup",
        element: (
          <PublicOnlyRoute>
            <SignUpPage />
          </PublicOnlyRoute>
        ),
      },
    ],
  },
  {
    path: "/",
    element: <Navigate to="/app" replace />,
  },
  {
    path: "/app",
    element: (
      <AppProviders>
        <ProtectedRoute>
          <ConsoleLayout />
        </ProtectedRoute>
      </AppProviders>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: "projects", element: <ProjectsPage /> },
      { path: "api-playground", element: <ApiPlaygroundPage /> },
      { path: "sdk-demo", element: <SdkDemoPage /> },
      {
        path: "projects/:projectId",
        element: (
          <ProjectProvider>
            <ProjectLayout />
          </ProjectProvider>
        ),
        children: [
          { index: true, element: <ProjectOverviewPage /> },
          { path: "database", element: <DatabaseExplorerPage /> },
          { path: "realtime", element: <RealtimePlaygroundPage /> },
          { path: "auth", element: <AuthenticationPage /> },
          { path: "rules", element: <SecurityRulesPage /> },
          { path: "playground", element: <ApiPlaygroundPage /> },
          { path: "api-keys", element: <ApiKeysPage /> },
          { path: "usage", element: <UsagePage /> },
        ],
      },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
]);
