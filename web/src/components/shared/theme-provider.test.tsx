import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider, useTheme } from "@/components/shared/theme-provider";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";

function Probe() {
  const { theme, resolvedTheme } = useTheme();
  return (
    <>
      <output aria-label="Theme preference">{theme}</output>
      <output aria-label="Resolved theme">{resolvedTheme}</output>
      <ThemeSwitcher />
    </>
  );
}

describe("theme foundation", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.dataset.theme = "dark";
    document.head.innerHTML = '<meta name="theme-color" content="#101318" />';
  });

  it("defaults to dark and persists only the non-sensitive theme preference", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText("Theme preference")).toHaveTextContent("dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#101318",
    );
    expect(localStorage.getItem("xfactor-theme")).toBeNull();
  });

  it("changes and persists the selected theme", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("combobox", { name: "Color theme" }));
    await user.click(screen.getByRole("option", { name: "Light" }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "light"));
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#f5f7fa",
    );
    expect(localStorage.getItem("xfactor-theme")).toBe("light");
  });

  it("resolves the system theme and reacts to a system preference change", async () => {
    localStorage.setItem("xfactor-theme", "system");
    let listener: (() => void) | undefined;
    let dark = false;
    window.matchMedia = (() => ({
      get matches() {
        return dark;
      },
      media: "(prefers-color-scheme: dark)",
      onchange: null,
      addEventListener: (_event: string, callback: () => void) => {
        listener = callback;
      },
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText("Resolved theme")).toHaveTextContent("light");
    dark = true;
    listener?.();
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "dark"));
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#101318",
    );
    expect(localStorage.getItem("xfactor-theme")).toBe("system");
  });
});
