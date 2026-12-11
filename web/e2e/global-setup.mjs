import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(webDirectory, "..");
const temporaryRoot = path.resolve(os.tmpdir());
const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const originalFixtureEnvironment = {
  email: process.env.F2_TEST_EMAIL,
  password: process.env.F2_TEST_PASSWORD,
  backendUrl: process.env.F2_TEST_BACKEND_URL,
  apiTarget: process.env.F2_TEST_API_TARGET,
};

function spawnAndWait(command, args, options, failureMessage) {
  const result = spawnSync(command, args, options);
  if (result.status !== 0) throw new Error(failureMessage);
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("Could not reserve an isolated test port."));
        return;
      }
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function waitForHttpOk(child, url, failureMessage) {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(failureMessage);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The isolated process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(failureMessage);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

function cleanupTemporaryDirectory(directory) {
  if (!directory) return;
  const target = path.resolve(directory);
  if (
    !target.startsWith(`${temporaryRoot}${path.sep}`) ||
    !path.basename(target).startsWith("xfactor-f2-auth-")
  ) {
    throw new Error("Refusing to remove files outside the isolated F2 test directory.");
  }
  rmSync(target, { recursive: true, force: true });
}

export default async function globalSetup() {
  const temporaryDirectory = mkdtempSync(path.join(temporaryRoot, "xfactor-f2-auth-"));
  const email = `f2-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString("base64url");
  const databasePath = path.join(temporaryDirectory, "isolated-auth.sqlite").replaceAll("\\", "/");
  let backendPort;
  let backendUrl;
  let backend;
  let vite;
  let cleaned = false;

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await stopChild(vite);
    await stopChild(backend);
    cleanupTemporaryDirectory(temporaryDirectory);
    if (originalFixtureEnvironment.email === undefined) delete process.env.F2_TEST_EMAIL;
    else process.env.F2_TEST_EMAIL = originalFixtureEnvironment.email;
    if (originalFixtureEnvironment.password === undefined) delete process.env.F2_TEST_PASSWORD;
    else process.env.F2_TEST_PASSWORD = originalFixtureEnvironment.password;
    if (originalFixtureEnvironment.backendUrl === undefined) delete process.env.F2_TEST_BACKEND_URL;
    else process.env.F2_TEST_BACKEND_URL = originalFixtureEnvironment.backendUrl;
    if (originalFixtureEnvironment.apiTarget === undefined) delete process.env.F2_TEST_API_TARGET;
    else process.env.F2_TEST_API_TARGET = originalFixtureEnvironment.apiTarget;
  };

  try {
    backendPort = await findAvailablePort();
    backendUrl = `http://127.0.0.1:${backendPort}`;
    const backendEnv = {
      ...process.env,
      APP_ENV: "test",
      DATABASE_URL: `sqlite:///${databasePath}`,
      EXECUTION_MODE: "DEMO",
      AI_PROVIDER: "openai",
      EMBEDDING_PROVIDER: "openai",
      POLICY_INDEX_DIRECTORY: path.join(temporaryDirectory, "policy-index"),
      AUTH_SIGNING_KEY: randomBytes(32).toString("hex"),
      OPENAI_API_KEY: "",
      GEMINI_API_KEY: "",
      F2_TEST_EMAIL: email,
      F2_TEST_PASSWORD: password,
      PYTHONDONTWRITEBYTECODE: "1",
    };

    spawnAndWait(
      python,
      ["-m", "alembic", "upgrade", "head"],
      { cwd: repositoryRoot, env: backendEnv, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
      "Alembic could not initialize the isolated authentication database.",
    );

    const seedScript = [
      "import os",
      "from backend.app.auth.security import hash_password",
      "from backend.app.db.session import create_db_engine, create_session_factory",
      "from backend.app.models import AppUser",
      "engine = create_db_engine(os.environ['DATABASE_URL'])",
      "session = create_session_factory(engine)()",
      "session.add(AppUser(email=os.environ['F2_TEST_EMAIL'], password_hash=hash_password(os.environ['F2_TEST_PASSWORD']), role='ADMIN'))",
      "session.commit()",
      "session.close()",
      "engine.dispose()",
    ].join("; ");
    spawnAndWait(
      python,
      ["-c", seedScript],
      { cwd: repositoryRoot, env: backendEnv, encoding: "utf8", maxBuffer: 5 * 1024 * 1024 },
      "The isolated fictional authentication account could not be provisioned.",
    );

    backend = spawn(
      python,
      [
        "-m",
        "uvicorn",
        "backend.app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(backendPort),
        "--no-access-log",
      ],
      { cwd: repositoryRoot, env: backendEnv, stdio: "ignore" },
    );
    await waitForHttpOk(
      backend,
      `${backendUrl}/health`,
      "The isolated FastAPI process did not become ready.",
    );

    const cleanViteEnv = { ...process.env, F2_TEST_API_TARGET: backendUrl };
    delete cleanViteEnv.NO_COLOR;
    delete cleanViteEnv.FORCE_COLOR;
    delete cleanViteEnv.F2_TEST_EMAIL;
    delete cleanViteEnv.F2_TEST_PASSWORD;
    delete cleanViteEnv.F2_TEST_BACKEND_URL;
    const viteCli = path.join(webDirectory, "node_modules", "vite", "bin", "vite.js");
    vite = spawn(
      process.execPath,
      [viteCli, "--host", "127.0.0.1", "--port", "4173", "--strictPort", "--bypass-lock"],
      { cwd: webDirectory, env: cleanViteEnv, stdio: "ignore" },
    );
    await waitForHttpOk(
      vite,
      "http://127.0.0.1:4173/",
      "The isolated Vite server did not become ready.",
    );

    process.env.F2_TEST_EMAIL = email;
    process.env.F2_TEST_PASSWORD = password;
    process.env.F2_TEST_BACKEND_URL = backendUrl;
    process.env.F2_TEST_API_TARGET = backendUrl;
  } catch (error) {
    await cleanup();
    throw error;
  }

  return cleanup;
}
