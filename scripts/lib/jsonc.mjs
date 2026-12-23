import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function formatOffset(text, offset) {
  const bounded = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let column = 1;
  for (let index = 0; index < bounded; index++) {
    if (text[index] === "\n") {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return `line ${line} column ${column}`;
}

function findTokenOffset(text, token) {
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === token) return index;
  }
  return -1;
}

function formatErrorPosition(error, text) {
  const message = errorMessage(error);
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  if (lineColumn) return `line ${lineColumn[1]} column ${lineColumn[2]}`;

  const position = /position (\d+)/.exec(message);
  if (position) return formatOffset(text, Number(position[1]));

  const token = /Unexpected token '(.)'/.exec(message);
  if (token) {
    const offset = findTokenOffset(text, token[1]);
    if (offset >= 0) return formatOffset(text, offset);
  }
  if (message.includes("Unexpected end of JSON input")) return formatOffset(text, text.length);
  return "unknown position";
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// Replace comments with whitespace so JSON.parse retains useful source positions.
function stripComments(text) {
  let output = "";
  let inString = false;
  let escaped = false;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      index++;
      continue;
    }

    if (char === '"') {
      inString = true;
      output += char;
      index++;
      continue;
    }

    if (char === "/" && text[index + 1] === "/") {
      output += "  ";
      index += 2;
      while (index < text.length && text[index] !== "\n" && text[index] !== "\r") {
        output += " ";
        index++;
      }
      continue;
    }

    if (char === "/" && text[index + 1] === "*") {
      output += "  ";
      index += 2;
      let closed = false;
      while (index < text.length) {
        if (text[index] === "*" && text[index + 1] === "/") {
          output += "  ";
          index += 2;
          closed = true;
          break;
        }
        const commentChar = text[index];
        output += commentChar === "\n" || commentChar === "\r" ? commentChar : " ";
        index++;
      }
      if (!closed) throw new SyntaxError("Unterminated block comment");
      continue;
    }

    output += char;
    index++;
  }

  return output;
}

function stripTrailingCommas(text) {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];

    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }

    if (char === ",") {
      let next = index + 1;
      while (next < text.length && /\s/.test(text[next])) next++;
      let previous = index - 1;
      while (previous >= 0 && /\s/.test(text[previous])) previous--;
      const previousChar = previous >= 0 ? text[previous] : "";
      const canBeTrailing = previousChar !== "{" && previousChar !== "[" && previousChar !== "," && previousChar !== ":";
      if (canBeTrailing && (text[next] === "}" || text[next] === "]")) {
        output += " ";
        continue;
      }
    }

    output += char;
  }

  return output;
}

export function parseJsonc(text, sourceName = "input") {
  const original = stripBom(text);
  let cleaned = original;

  try {
    cleaned = stripTrailingCommas(stripComments(original));
    return JSON.parse(cleaned);
  } catch (error) {
    const detail = formatErrorPosition(error, cleaned);
    throw new SyntaxError(`${sourceName} is not valid JSONC (${detail})`);
  }
}

function runningAsCli() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

async function main() {
  const configPath = process.argv[2];
  if (!configPath) {
    console.error("usage: node scripts/lib/jsonc.mjs <path>");
    process.exitCode = 2;
    return;
  }

  try {
    const text = await readFile(configPath, "utf8");
    const parsed = parseJsonc(text, configPath);
    process.stdout.write(`${JSON.stringify(parsed)}\n`);
  } catch (error) {
    console.error(errorMessage(error));
    process.exitCode = 1;
  }
}

if (runningAsCli()) main();
