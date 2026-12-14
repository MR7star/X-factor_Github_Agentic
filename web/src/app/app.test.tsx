import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app/app";
import { AppProviders } from "@/app/providers";
import { appRoutes } from "@/app/routes";
import { GlobalErrorBoundary } from "@/components/shared/error-boundary";
import { ErrorState, EmptyState, LoadingState } from "@/components/shared/states";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function renderApp() {
  return render(
    <AppProviders>
      <App router={createMemoryRouter(appRoutes, { initialEntries: [window.location.pathname] })} />
    </AppProviders>,
  );
}

describe("foundation application", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("requires a verified account before opening the workspace", async () => {
    await act(async () => {
      renderApp();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Email address" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Application" })).not.toBeInTheDocument();
  });

  it("handles not-found routes", async () => {
    window.history.replaceState({}, "", "/route-that-does-not-exist");
    renderApp();
    expect(
      await screen.findByRole("heading", { name: "This page is not available" }),
    ).toBeInTheDocument();
  });

  it("renders labeled controls and loading, empty, and error states accessibly", () => {
    render(
      <>
        <Label htmlFor="query">Query</Label>
        <Input id="query" />
        <Button>Save preferences</Button>
        <LoadingState label="Loading data" />
        <EmptyState description="No matching items." />
        <ErrorState description="Try again later." />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Query" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save preferences" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading data" })).toBeInTheDocument();
    expect(screen.getByText("No matching items.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Try again later.");
  });

  it("supports responsive page headers and labeled sections with optional actions", () => {
    render(
      <PageContainer>
        <PageHeader
          section="Operations"
          title="Approval overview"
          description="Review assigned records."
          actions={<Button>Refresh</Button>}
        />
        <PageSection
          title="Assigned queue"
          description="Planned for a later stage."
          actions={<Button>Filter</Button>}
        >
          <p>Queue content</p>
        </PageSection>
      </PageContainer>,
    );
    expect(screen.getByRole("heading", { name: "Approval overview" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Assigned queue" })).toHaveTextContent(
      "Queue content",
    );
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  });

  it("shows a safe global fallback when a route component throws", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Broken(): ReactNode {
      throw new Error("private internal detail");
    }
    render(
      <MemoryRouter>
        <GlobalErrorBoundary>
          <Broken />
        </GlobalErrorBoundary>
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("heading", { name: "This page could not be displayed" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("private internal detail")).not.toBeInTheDocument();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
