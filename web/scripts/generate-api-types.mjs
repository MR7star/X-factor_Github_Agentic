import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@hey-api/openapi-ts";

const webDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(webDirectory, "..");
const generatedDirectory = path.join(webDirectory, "src", "api", "generated");
const checkOnly = process.argv.includes("--check");
const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const temporaryDirectory = mkdtempSync(path.join(webDirectory, ".tmp-openapi-"));

const exportScript = String.raw`
import json
import tempfile
from pathlib import Path

from backend.app.core import config

with tempfile.TemporaryDirectory(prefix="xfactor-openapi-policy-") as isolated_policy_dir:
    settings = config.Settings(
        _env_file=None,
        APP_ENV="test",
        DATABASE_URL="sqlite://",
        EXECUTION_MODE="DEMO",
        AI_PROVIDER="openai",
        EMBEDDING_PROVIDER="openai",
        POLICY_INDEX_DIRECTORY=isolated_policy_dir,
    )
    config.get_settings = lambda: settings
    from backend.app.main import app
    print("XF_OPENAPI_JSON:")
    print(json.dumps(app.openapi(), separators=(",", ":")))
`;

function listFiles(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(absolute, relative) : [relative];
  });
}

try {
  const exported = spawnSync(python, ["-c", exportScript], {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (exported.status !== 0) {
    throw new Error("The isolated FastAPI OpenAPI export failed.");
  }

  const marker = "XF_OPENAPI_JSON:";
  const markerIndex = exported.stdout.lastIndexOf(marker);
  if (markerIndex < 0) throw new Error("The isolated FastAPI schema export did not complete.");
  const openApi = JSON.parse(exported.stdout.slice(markerIndex + marker.length).trim());
  if (openApi.info?.title !== "X-Factor") {
    throw new Error("The exported schema did not identify the X-Factor FastAPI application.");
  }
  await createClient({
    input: openApi,
    output: { path: temporaryDirectory, postProcess: ["prettier"] },
    plugins: ["@hey-api/typescript"],
  });

  const generatedFiles = listFiles(temporaryDirectory).sort();
  if (generatedFiles.length === 0) throw new Error("The OpenAPI generator produced no files.");

  if (checkOnly) {
    const committedFiles = listFiles(generatedDirectory).sort();
    const sameNames = JSON.stringify(generatedFiles) === JSON.stringify(committedFiles);
    const sameContent =
      sameNames &&
      generatedFiles.every(
        (relative) =>
          readFileSync(path.join(temporaryDirectory, relative), "utf8") ===
          readFileSync(path.join(generatedDirectory, relative), "utf8"),
      );
    if (!sameContent) {
      console.error(
        "Generated API contracts are stale. Run npm run api:types and review the result.",
      );
      process.exitCode = 1;
    } else {
      console.log(
        `OpenAPI contract drift check passed (${generatedFiles.length} generated file(s)).`,
      );
    }
  } else {
    const safeTarget = path.resolve(generatedDirectory);
    if (!safeTarget.startsWith(`${path.resolve(webDirectory)}${path.sep}`)) {
      throw new Error("Refusing to write generated contracts outside web/src.");
    }
    rmSync(safeTarget, { recursive: true, force: true });
    mkdirSync(safeTarget, { recursive: true });
    cpSync(temporaryDirectory, safeTarget, { recursive: true });
    console.log(
      `Generated ${generatedFiles.length} OpenAPI contract file(s) in src/api/generated.`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "OpenAPI generation failed.");
  process.exitCode = 1;
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
