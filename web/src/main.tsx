import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { App } from "@/app/app";
import { AppProviders } from "@/app/providers";
import { appRoutes } from "@/app/routes";
import "@/styles/globals.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
const router = createBrowserRouter(appRoutes);

createRoot(root).render(
  <StrictMode>
    <AppProviders>
      <App router={router} />
    </AppProviders>
  </StrictMode>,
);
