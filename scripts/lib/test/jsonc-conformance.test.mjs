import test from "node:test";
import assert from "node:assert/strict";

import { parseJsonc as parseTypeScript } from "../../../mcp/dist/jsonc.js";
import { parseJsonc as parseJavaScript } from "../jsonc.mjs";

const cases = [
  {
    name: "strict JSON",
    input: '{"providers":{"active":{"baseUrl":"https://api.example.com"}}}',
    expected: { providers: { active: { baseUrl: "https://api.example.com" } } },
  },
  {
    name: "line comments and trailing commas",
    input: '{\n // comment\n "providers": {\n "active": {"baseUrl":"https://api.example.com"}, // trailing\n },\n} //,',
    expected: { providers: { active: { baseUrl: "https://api.example.com" } } },
  },
  {
    name: "block comments",
    input: '{"providers": {/* before */ "active": {"baseUrl":"https://api.example.com"} /* after */}}',
    expected: { providers: { active: { baseUrl: "https://api.example.com" } } },
  },
  {
    name: "comment markers inside strings",
    input: '{"url":"https://api.example.com//path/*literal*/","quoted":"say \\"// not a comment\\"","//key":"/* not a comment */"}',
    expected: {
      url: "https://api.example.com//path/*literal*/",
      quoted: 'say "// not a comment"',
      "//key": "/* not a comment */",
    },
  },
  {
    name: "commented-out provider",
    input: '{"providers":{"active":{"baseUrl":"https://active.example.com"},// "disabled":{"baseUrl":"https://disabled.example.com"}\n}}',
    expected: { providers: { active: { baseUrl: "https://active.example.com" } } },
  },
  {
    name: "leading BOM",
    input: '\uFEFF{"providers":{}}',
    expected: { providers: {} },
  },
];

for (const item of cases) {
  test(`JSONC conformance: ${item.name}`, () => {
    // Arrange
    const input = item.input;

    // Act
    const typescriptResult = parseTypeScript(input);
    const javascriptResult = parseJavaScript(input);

    // Assert
    assert.deepEqual([typescriptResult, javascriptResult], [item.expected, item.expected]);
  });
}

test("JSONC conformance: malformed input has position without content", () => {
  // Arrange
  const inputs = ['{"providers":{"broken":} /* secret-content */}', '{"providers": {,}}'];

  // Act
  const errors = inputs.flatMap((input) =>
    [parseTypeScript, parseJavaScript].map((parse) => {
      try {
        parse(input, "provider-config");
      } catch (error) {
        return error;
      }
      return null;
    }),
  );

  // Assert
  assert.ok(
    errors.every(
      (error) =>
        error instanceof SyntaxError &&
        error.message.includes("provider-config") &&
        /line \d+ column \d+/.test(error.message) &&
        !error.message.includes("secret-content"),
    ),
  );
});
