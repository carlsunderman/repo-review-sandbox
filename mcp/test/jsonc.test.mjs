import test from "node:test";
import assert from "node:assert/strict";

import { parseJsonc } from "../dist/jsonc.js";

test("strict JSON parses unchanged", () => {
  // Arrange
  const input = '{"providers":{"active":{"baseUrl":"https://api.example.com"}}}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, JSON.parse(input));
});

test("full-line and trailing line comments are ignored", () => {
  // Arrange
  const input = '{\n  // provider comment\n  "providers": {\n    "active": {"baseUrl": "https://api.example.com"}, // trailing\n  }\n} //,';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, { providers: { active: { baseUrl: "https://api.example.com" } } });
});

test("block comments are ignored", () => {
  // Arrange
  const input = '{"providers": {/* before */ "active": {"baseUrl": "https://api.example.com"} /* after */}}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, { providers: { active: { baseUrl: "https://api.example.com" } } });
});

test("trailing commas are accepted", () => {
  // Arrange
  const input = '{"providers":{"active":{"baseUrl":"https://api.example.com",},},}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, { providers: { active: { baseUrl: "https://api.example.com" } } });
});

test("comment markers and escaped quotes inside strings are preserved", () => {
  // Arrange
  const input = '{"url":"https://api.example.com//path/*literal*/","quoted":"say \\"// not a comment\\"","//key":"/* not a comment */"}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, {
    url: "https://api.example.com//path/*literal*/",
    quoted: 'say "// not a comment"',
    "//key": "/* not a comment */",
  });
});

test("a commented-out provider remains absent", () => {
  // Arrange
  const input = '{"providers":{"active":{"baseUrl":"https://active.example.com"},// "disabled":{"baseUrl":"https://disabled.example.com"}\n}}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(Object.keys(actual.providers), ["active"]);
});

test("a leading BOM is ignored", () => {
  // Arrange
  const input = '\uFEFF{"providers":{}}';

  // Act
  const actual = parseJsonc(input);

  // Assert
  assert.deepEqual(actual, { providers: {} });
});

test("malformed JSONC reports its source position without echoing content", () => {
  // Arrange
  const input = '{"providers":{"broken":} /* secret-content */}';

  // Act and Assert
  assert.throws(
    () => parseJsonc(input, "provider-config"),
    (error) =>
      error instanceof SyntaxError &&
      error.message.includes("provider-config") &&
      /line \d+ column \d+/.test(error.message) &&
      !error.message.includes("secret-content"),
  );
});

test("a leading comma is not silently accepted as a trailing comma", () => {
  // Arrange
  const input = '{"providers": {,}}';

  // Act and Assert
  assert.throws(() => parseJsonc(input), SyntaxError);
});
