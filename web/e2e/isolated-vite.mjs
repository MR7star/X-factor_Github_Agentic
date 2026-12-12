import { createServer } from "vite";

const backend = process.env.XF_E2E_BACKEND;
const identity = process.env.XF_E2E_IDENTITY;
const identityPath = "/__playwright_identity";
if (!backend || !/^http:\/\/127\.0\.0\.1:\d+$/.test(backend) || !identity || !process.send) {
  throw new Error("Missing isolated browser-test configuration.");
}

const proxy = { target: backend, changeOrigin: true };
const server = await createServer({
  envDir: false,
  server: {
    host: "127.0.0.1",
    port: 0,
    strictPort: true,
    watch: null,
    proxy: { "/api": proxy, "/health": proxy, [identityPath]: proxy },
  },
  plugins: [
    {
      name: "verify-playwright-backend",
      configureServer(vite) {
        vite.middlewares.use(async (request, response, next) => {
          if (!/^\/(api|health)(\/|\?|$)/.test(request.url ?? "")) return next();
          try {
            const result = await fetch(`${backend}${identityPath}`, {
              redirect: "error",
              signal: AbortSignal.timeout(1_000),
            });
            if (result.ok && (await result.text()) === identity) return next();
          } catch {
            // The browser never gets a fallback API target.
          }
          response.writeHead(503).end();
        });
      },
    },
  ],
});
await server.listen();
const address = server.httpServer?.address();
if (!address || typeof address === "string")
  throw new Error("The isolated Vite listener is missing.");
process.send(`http://127.0.0.1:${address.port}`);
process.on("disconnect", () => void server.close());
