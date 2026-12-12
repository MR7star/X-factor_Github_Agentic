import { act, lazy, Suspense, type ComponentType } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { GlobalErrorBoundary } from "@/components/shared/error-boundary";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("lazy route rendering", () => {
  it("shows a loading state until the route module resolves", async () => {
    const module = deferred<{ default: ComponentType }>();
    const LazyPage = lazy(() => module.promise);
    render(
      <MemoryRouter>
        <GlobalErrorBoundary>
          <Suspense fallback={<p>Loading workspace page</p>}>
            <LazyPage />
          </Suspense>
        </GlobalErrorBoundary>
      </MemoryRouter>,
    );

    expect(screen.getByText("Loading workspace page")).toBeVisible();
    await act(async () => {
      module.resolve({ default: () => <h1>Workspace loaded</h1> });
      await module.promise;
    });
    expect(screen.getByRole("heading", { name: "Workspace loaded" })).toBeVisible();
  });

  it("hides import failure details behind the generic recovery boundary", async () => {
    const module = deferred<{ default: ComponentType }>();
    const LazyPage = lazy(() => module.promise);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(
        <MemoryRouter>
          <GlobalErrorBoundary>
            <Suspense fallback={<p>Loading workspace page</p>}>
              <LazyPage />
            </Suspense>
          </GlobalErrorBoundary>
        </MemoryRouter>,
      );

      await act(async () => {
        module.reject(new Error("private chunk URL and provider secret"));
        await module.promise.catch(() => undefined);
      });
      expect(
        screen.getByRole("heading", { name: "This page could not be displayed" }),
      ).toBeVisible();
      expect(screen.queryByText(/provider secret|private chunk URL/)).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Return to start" })).toHaveAttribute("href", "/");
    } finally {
      consoleError.mockRestore();
    }
  });
});
