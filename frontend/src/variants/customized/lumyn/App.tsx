import { lazy, Suspense, useEffect } from "react"
import { Navigate, Route, Routes } from "react-router-dom"
import IntelligencePage from "../../../shared/IntelligencePage"
import { createIntelligenceApi } from "../../../shared/intelligenceApi"
import { BaseUrl } from "../BaseUrl"
import { ChangePasswordRoute } from "./components/auth/ChangePasswordRoute"
import { ProtectedRoute } from "./components/auth/ProtectedRoute"
import { PageContentSkeleton } from "./components/dashboard/PageContentSkeleton"
import { PageErrorBoundary } from "./components/errors/PageErrorBoundary"
import { LoginPage } from "./pages/LoginPage"
import { LoginPhotoPage } from "./pages/LoginPhotoPage"

const DashboardLayout = lazy(() =>
  import("./components/dashboard/DashboardLayout").then((module) => ({
    default: module.DashboardLayout,
  })),
)

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((module) => ({
    default: module.DashboardPage,
  })),
)

const FloorPlanPage = lazy(() =>
  import("./pages/FloorPlanPage").then((module) => ({
    default: module.FloorPlanPage,
  })),
)

const CreateAreaGroupPage = lazy(() =>
  import("./pages/CreateAreaGroupPage").then((module) => ({
    default: module.CreateAreaGroupPage,
  })),
)

const SchedulesPage = lazy(() =>
  import("./pages/SchedulesPage").then((module) => ({
    default: module.SchedulesPage,
  })),
)

const CreateSchedulePage = lazy(() =>
  import("./pages/CreateSchedulePage").then((module) => ({
    default: module.CreateSchedulePage,
  })),
)

const EditSchedulePage = lazy(() =>
  import("./pages/EditSchedulePage").then((module) => ({
    default: module.EditSchedulePage,
  })),
)

const QuickControlsPage = lazy(() =>
  import("./pages/QuickControlsPage").then((module) => ({
    default: module.QuickControlsPage,
  })),
)

const CreateQuickControlPage = lazy(() =>
  import("./pages/CreateQuickControlPage").then((module) => ({
    default: module.CreateQuickControlPage,
  })),
)

const EditQuickControlPage = lazy(() =>
  import("./pages/EditQuickControlPage").then((module) => ({
    default: module.EditQuickControlPage,
  })),
)

const ActivityReportPage = lazy(() =>
  import("./pages/ActivityReportPage").then((module) => ({
    default: module.ActivityReportPage,
  })),
)

const HelpPage = lazy(() =>
  import("./pages/HelpPage").then((module) => ({
    default: module.HelpPage,
  })),
)

const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
)

const WorkspacePage = lazy(() =>
  import("./pages/WorkspacePage").then((module) => ({
    default: module.WorkspacePage,
  })),
)

const ChangePasswordPage = lazy(() =>
  import("./pages/ChangePasswordPage").then((module) => ({
    default: module.ChangePasswordPage,
  })),
)

function AppPageFallback() {
  return <PageContentSkeleton />
}

const intelligenceApi = createIntelligenceApi(BaseUrl)

function App() {
  useEffect(() => {
    const previousTitle = document.title
    document.title = "Lumyn"
    return () => {
      document.title = previousTitle
    }
  }, [])

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
        <Route path="/login-1" element={<LoginPhotoPage />} />
        <Route
          path="/change-password"
          element={
            <ChangePasswordRoute>
              <Suspense fallback={<AppPageFallback />}>
                <ChangePasswordPage />
              </Suspense>
            </ChangePasswordRoute>
          }
        />
        <Route
          element={
            <ProtectedRoute>
              <Suspense fallback={<AppPageFallback />}>
                <DashboardLayout />
              </Suspense>
            </ProtectedRoute>
          }
        >
          <Route path="/intelligence" element={<IntelligencePage api={intelligenceApi} />} />
          <Route
            path="/dashboard/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <DashboardPage />
              </Suspense>
            }
          />
          <Route
            path="/floor-plan/area-group/new"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <CreateAreaGroupPage />
              </Suspense>
            }
          />
          <Route
            path="/floor-plan/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <FloorPlanPage />
              </Suspense>
            }
          />
          <Route
            path="/schedules/edit/:scheduleId"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <EditSchedulePage />
              </Suspense>
            }
          />
          <Route
            path="/schedules/new"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <CreateSchedulePage />
              </Suspense>
            }
          />
          <Route
            path="/schedules/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <SchedulesPage />
              </Suspense>
            }
          />
          <Route
            path="/quick-controls/new"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <CreateQuickControlPage />
              </Suspense>
            }
          />
          <Route
            path="/quick-controls/edit/:controlId"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <EditQuickControlPage />
              </Suspense>
            }
          />
          <Route
            path="/quick-controls/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <QuickControlsPage />
              </Suspense>
            }
          />
          <Route
            path="/activity-report/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <ActivityReportPage />
              </Suspense>
            }
          />
          <Route
            path="/help/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <HelpPage />
              </Suspense>
            }
          />
          <Route
            path="/workspace/*"
            element={
              <Suspense fallback={<AppPageFallback />}>
                <WorkspacePage />
              </Suspense>
            }
          />
          <Route
            path="/settings/*"
            element={
              <PageErrorBoundary>
                <Suspense fallback={<AppPageFallback />}>
                  <SettingsPage />
                </Suspense>
              </PageErrorBoundary>
            }
          />
          <Route
            path="/maintenance"
            element={<Navigate to="/settings/maintenance" replace />}
          />
        </Route>
        <Route path="/" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}

export default App
