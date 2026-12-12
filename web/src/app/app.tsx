import { Suspense, type ComponentProps } from "react";
import { RouterProvider } from "react-router";
import { GlobalErrorBoundary } from "@/components/shared/error-boundary";
import { LoadingState } from "@/components/shared/states";

export function App({ router }: { router: ComponentProps<typeof RouterProvider>["router"] }) {
  return (
    <GlobalErrorBoundary>
      <Suspense
        fallback={
          <main className="mx-auto max-w-5xl p-8">
            <LoadingState label="Loading page" />
          </main>
        }
      >
        <RouterProvider router={router} />
      </Suspense>
    </GlobalErrorBoundary>
  );
}
