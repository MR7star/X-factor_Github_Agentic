import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { GlobalErrorBoundary } from "@/components/shared/error-boundary";
import { LoadingState } from "@/components/shared/states";
import { HomePage } from "@/routes/home-page";
import { NotFoundPage } from "@/routes/not-found-page";

const DesignSystemPage = import.meta.env.DEV
  ? lazy(() =>
      import("@/routes/design-system-page").then((module) => ({
        default: module.DesignSystemPage,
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
            <Route path="/" element={<HomePage />} />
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
