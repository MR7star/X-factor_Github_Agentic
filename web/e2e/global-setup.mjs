import { fork, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const e2eDirectory = path.dirname(fileURLToPath(import.meta.url));
const webDirectory = path.resolve(e2eDirectory, "..");
const repositoryRoot = path.resolve(webDirectory, "..");
const temporaryRoot = path.resolve(os.tmpdir());
const prefix = "xfactor-browser-";
const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");

async function waitForBackend(child, portFile, identity, diagnostics = () => "") {
  // Cold Windows imports and temporary policy indexing can take longer on this checkout.
  for (let attempt = 0; attempt < 360; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    try {
      const port = Number(readFileSync(portFile, "utf8"));
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error();
      const origin = `http://127.0.0.1:${port}`;
      const response = await fetch(`${origin}/__playwright_identity`, {
        redirect: "error",
        signal: AbortSignal.timeout(800),
      });
      if (response.ok && (await response.text()) === identity) return origin;
    } catch {
      // The dedicated server may still be starting.
    }
    await delay(250);
  }
  throw new Error(`The isolated FastAPI backend did not prove its identity. ${diagnostics()}`);
}

function waitForVite(child) {
  return new Promise((resolve, reject) => {
    const failure = () => reject(new Error("The isolated Vite server did not start."));
    const timer = setTimeout(failure, 30_000);
    timer.unref();
    child.once("exit", () => {
      clearTimeout(timer);
      failure();
    });
    child.once("error", () => {
      clearTimeout(timer);
      failure();
    });
    child.once("message", (origin) => {
      clearTimeout(timer);
      if (typeof origin === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) resolve(origin);
      else failure();
    });
  });
}

async function stopChild(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    // The Windows venv launcher can own a second process with the fixture's
    // working directory open. Stop only this test-owned tree before cleanup.
    if (process.platform === "win32") {
      const stopped = spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
        windowsHide: true,
        timeout: 5000,
      });
      if (stopped.status === 0) return;
    }
    child.kill();
  });
}

export async function startIsolatedSession({
  executionHistory = false,
  production = process.env.XF_E2E_PRODUCTION === "1",
} = {}) {
  const directory = mkdtempSync(path.join(temporaryRoot, prefix));
  const portFile = path.join(directory, "backend-port");
  const identity = randomUUID();
  const accounts = Object.fromEntries(
    ["CUSTOMER", "CUSTOMER_B", "APPROVER", "APPROVER_EMPTY", "ADMIN"].map((role) => [
      role,
      {
        email: `browser-${role.toLowerCase()}-${randomUUID()}@example.test`,
        password: randomBytes(24).toString("base64url"),
      },
    ]),
  );
  const email = `browser-admin-smoke-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString("base64url");
  const databasePath = path.join(directory, "auth.sqlite").replaceAll("\\", "/");
  let backend;
  let vite;
  let cleaningUp = false;

  async function cleanup() {
    cleaningUp = true;
    await stopChild(vite);
    await stopChild(backend);
    const target = path.resolve(directory);
    if (path.dirname(target) !== temporaryRoot || !path.basename(target).startsWith(prefix)) {
      throw new Error("Unexpected isolated browser-test directory.");
    }
    // Windows may briefly retain handles after the fixture processes exit.
    rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  try {
    const env = {
      ...process.env,
      PYTHONPATH: repositoryRoot,
      PYTHONDONTWRITEBYTECODE: "1",
      APP_ENV: "test",
      APP_NAME: "X-Factor browser test",
      DATABASE_URL: `sqlite:///${databasePath}`,
      EXECUTION_MODE: "DEMO",
      AI_PROVIDER: "openai",
      EMBEDDING_PROVIDER: "openai",
      POLICY_INDEX_DIRECTORY: path.join(directory, "policy-index"),
      AUTH_SIGNING_KEY: randomBytes(32).toString("hex"),
      OPENAI_API_KEY: "",
      GEMINI_API_KEY: "",
      XF_E2E_IDENTITY: identity,
      XF_E2E_EMAIL: email,
      XF_E2E_PASSWORD: password,
      XF_E2E_ACCOUNTS: JSON.stringify(accounts),
      XF_E2E_EXECUTION_HISTORY: executionHistory ? "1" : "0",
    };
    const migration = spawnSync(
      python,
      ["-m", "alembic", "-c", path.join(repositoryRoot, "alembic.ini"), "upgrade", "head"],
      { cwd: directory, env, stdio: "ignore", timeout: 60_000 },
    );
    if (migration.status !== 0)
      throw new Error("Alembic could not initialize the temporary database.");

    backend = spawn(python, [path.join(e2eDirectory, "isolated-backend.py")], {
      cwd: directory,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    backend.on("error", () => {});
    let backendOutput = "";
    const captureBackendOutput = (chunk) => {
      backendOutput = `${backendOutput}${chunk}`.slice(-4000);
    };
    backend.stdout.on("data", captureBackendOutput);
    backend.stderr.on("data", captureBackendOutput);
    const backendOrigin = await waitForBackend(backend, portFile, identity, () => backendOutput);

    const viteEnv = {
      ...process.env,
      XF_E2E_BACKEND: backendOrigin,
      XF_E2E_IDENTITY: identity,
      XF_E2E_WEB_BUILD: path.join(directory, "web-build"),
      XF_E2E_PRODUCTION: production ? "1" : "0",
    };
    delete viteEnv.XF_E2E_SESSION;
    vite = fork(path.join(e2eDirectory, "isolated-vite.mjs"), [], {
      cwd: webDirectory,
      env: viteEnv,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let viteOutput = "";
    const captureViteOutput = (chunk) => {
      viteOutput = `${viteOutput}${chunk}`.slice(-4000);
    };
    vite.stdout.on("data", captureViteOutput);
    vite.stderr.on("data", captureViteOutput);
    vite.once("exit", (code, signal) => {
      if (!cleaningUp) {
        console.error(
          `Isolated Vite exited unexpectedly (code ${code}, signal ${signal}).\n${viteOutput}`,
        );
      }
    });
    const baseURL = await waitForVite(vite);
    const response = await fetch(`${baseURL}/__playwright_identity`, {
      redirect: "error",
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok || (await response.text()) !== identity) {
      throw new Error("The test frontend did not proxy to the expected FastAPI instance.");
    }
    const session = {
      baseURL,
      backendOrigin,
      identity,
      email,
      password,
      accounts,
    };
    return { session, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export default async function globalSetup() {
  const { session, cleanup } = await startIsolatedSession();
  process.env.XF_E2E_SESSION = JSON.stringify(session);
  return async () => {
    delete process.env.XF_E2E_SESSION;
    await cleanup();
  };
}
