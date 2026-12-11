import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { GlobalErrorBoundary } from "@/components/shared/error-boundary";
import { LoadingState } from "@/components/shared/states";
import { AccessDeniedPage } from "@/features/auth/access-denied-page";
import { LoginPage } from "@/features/auth/login-page";
import { PublicOnlyRoute, RequireAuth, RequireRole } from "@/features/auth/route-guards";
import { HomePage } from "@/routes/home-page";
import { NotFoundPage } from "@/routes/not-found-page";

const DesignSystemPage = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/design-system-page").then((module) => ({
        default: module.DesignSystemPage,
      })),
    )
  : null;
const AuthRolePreview = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/auth-role-preview").then((module) => ({
        default: module.AuthRolePreview,
      })),
    )
  : null;

export function App() {
  return (
    <BrowserRouter>
      <GlobalErrorBoundary>
        <Suspense
          fallback={
            <main className="mx-auto max-w-5xl p-8">
              <LoadingState label="Loading page" />
            </main>
          }
        >
          <Routes>
            <Route
              path="/login"
              element={
                <PublicOnlyRoute>
                  <LoginPage />
                </PublicOnlyRoute>
              }
            />
            <Route element={<RequireAuth />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/access-denied" element={<AccessDeniedPage />} />
              {import.meta.env.DEV && AuthRolePreview && (
                <Route element={<RequireRole roles={["APPROVER"]} />}>
                  <Route path="/__auth-role-boundary" element={<AuthRolePreview />} />
                </Route>
              )}
            </Route>
            {import.meta.env.DEV && DesignSystemPage && (
              <Route path="/__design-system" element={<DesignSystemPage />} />
            )}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </GlobalErrorBoundary>
    </BrowserRouter>
  );
}
