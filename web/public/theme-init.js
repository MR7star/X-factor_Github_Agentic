(() => {
  try {
    const preference = globalThis.localStorage.getItem("xfactor-theme");
    const theme = ["light", "dark", "system"].includes(preference) ? preference : "dark";
    const resolved =
      theme === "system"
        ? globalThis.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : theme;
    globalThis.document.documentElement.dataset.theme = resolved;
    globalThis.document.documentElement.dataset.themePreference = theme;
    globalThis.document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", resolved === "dark" ? "#09090b" : "#fafafa");
  } catch {
    globalThis.document.documentElement.dataset.theme = "dark";
    globalThis.document.documentElement.dataset.themePreference = "dark";
  }
})();
