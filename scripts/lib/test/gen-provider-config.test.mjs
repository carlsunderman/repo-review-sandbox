import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../gen-provider-config.py", import.meta.url));

function runCli(configText) {
  const directory = mkdtempSync(join(tmpdir(), "repo-review-jsonc-"));
  try {
    const config = join(directory, "models.json");
    const output = join(directory, "providers.json");
    writeFileSync(config, configText);
    const result = spawnSync(
      process.env.PYTHON ?? "python3",
      [SCRIPT, "--config", config, "--spec", "active/test-model", "--out", output],
      { encoding: "utf8" },
    );
    const generated = existsSync(output)
      ? JSON.parse(readFileSync(output, "utf8"))
      : null;
    return { result, generated };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("provider config CLI accepts JSONC", () => {
  // Arrange
  const configText = `{
    // synthetic credentials only
    "providers": {
      "active": {
        "baseUrl": "https://api.example.com",
        "apiKey": "test-key",
      },
    },
  }`;

  // Act
  const { result, generated } = runCli(configText);

  // Assert
  assert.deepEqual(
    { status: result.status, stderr: result.stderr, providers: generated?.providers },
    {
      status: 0,
      stderr: "",
      providers: {
        active: { baseUrl: "https://api.example.com", apiKey: "$REVIEW_API_KEY" },
      },
    },
  );
});

test("provider config CLI reports malformed JSONC without content", () => {
  // Arrange
  const configText = '{"providers":{"broken":} /* secret-content */}';

  // Act
  const { result } = runCli(configText);

  // Assert
  assert.ok(
    result.status !== 0 &&
      /line \d+ column \d+/.test(result.stderr) &&
      !result.stderr.includes("secret-content"),
  );
});
