// Tests for scripts/lib/classify-host.mjs (M-08, shared host classifier).
//
// CIDR policy under test: only host routes are accepted - /32 for IPv4 and
// /128 for IPv6. A wider prefix (e.g. /24, /64) is REJECTED as invalid because
// appending it to docker/egress/allow-nets.txt would widen egress beyond the
// single provider host.

import test from "node:test";
import assert from "node:assert/strict";
import { classifyHost, allowNetsEntry } from "../classify-host.mjs";

const classifyCases = [
  { name: "bare IPv4", input: "10.0.0.5", kind: "ipv4", normalized: "10.0.0.5" },
  { name: "IPv4 with surrounding whitespace", input: " 10.0.0.5 ", kind: "ipv4", normalized: "10.0.0.5" },
  { name: "IPv4 /32 accepted", input: "10.0.0.5/32", kind: "ipv4", normalized: "10.0.0.5" },
  { name: "IPv4 /24 rejected", input: "10.0.0.5/24", kind: "invalid", normalized: "" },
  { name: "bracketed IPv6", input: "[fd00::1]", kind: "ipv6", normalized: "fd00::1" },
  { name: "bare IPv6", input: "fd00::1", kind: "ipv6", normalized: "fd00::1" },
  { name: "uncompressed IPv6 canonicalized", input: "fd00:0:0:0:0:0:0:1", kind: "ipv6", normalized: "fd00::1" },
  { name: "uppercase IPv6 canonicalized", input: "FD00::1", kind: "ipv6", normalized: "fd00::1" },
  { name: "IPv6 /128 accepted", input: "fd00::1/128", kind: "ipv6", normalized: "fd00::1" },
  { name: "bracketed IPv6 /128 accepted", input: "[fd00::1]/128", kind: "ipv6", normalized: "fd00::1" },
  { name: "IPv6 /64 rejected", input: "fd00::1/64", kind: "invalid", normalized: "" },
  { name: "IPv6 zone id rejected", input: "fe80::1%eth0", kind: "invalid", normalized: "" },
  { name: "loopback IPv6 canonicalized", input: "[0:0:0:0:0:0:0:1]", kind: "ipv6", normalized: "::1" },
  { name: "uppercase hostname lowercased", input: "API.OpenAI.COM", kind: "hostname", normalized: "api.openai.com" },
  { name: "localhost is a hostname", input: "localhost", kind: "hostname", normalized: "localhost" },
  { name: "empty string", input: "", kind: "invalid", normalized: "" },
  { name: "whitespace only", input: "   \t ", kind: "invalid", normalized: "" },
  { name: "garbage with spaces", input: "not an ip", kind: "invalid", normalized: "" },
  { name: "garbage internal space", input: "exa mple.com", kind: "invalid", normalized: "" },
  { name: "dotted-quad with leading zero", input: "010.0.0.1", kind: "invalid", normalized: "" },
  { name: "dotted-quad out of range", input: "10.0.0.999", kind: "invalid", normalized: "" },
  { name: "CIDR on hostname rejected", input: "api.example.com/32", kind: "invalid", normalized: "" },
  { name: "trailing-dot sentinel rejected", input: "invalid.", kind: "invalid", normalized: "" },
  { name: "non-string input", input: null, kind: "invalid", normalized: "" },
];

for (const c of classifyCases) {
  test(`classifyHost: ${c.name}`, () => {
    assert.deepEqual(classifyHost(c.input), { kind: c.kind, normalized: c.normalized });
  });
}

const allowNetsCases = [
  { name: "IPv4 -> /32", input: "10.0.0.5", expected: "10.0.0.5/32" },
  { name: "IPv4 /32 -> /32", input: "10.0.0.5/32", expected: "10.0.0.5/32" },
  { name: "bracketed IPv6 -> canonical /128", input: "[fd00::1]", expected: "fd00::1/128" },
  { name: "uncompressed IPv6 /128 -> canonical /128", input: "fd00:0:0::1/128", expected: "fd00::1/128" },
  { name: "hostname -> null", input: "api.openai.com", expected: null },
  { name: "uppercase hostname -> null", input: "API.OpenAI.COM", expected: null },
  { name: "garbage -> null", input: "not an ip", expected: null },
  { name: "empty -> null", input: "", expected: null },
];

for (const c of allowNetsCases) {
  test(`allowNetsEntry: ${c.name}`, () => {
    assert.equal(allowNetsEntry(c.input), c.expected);
  });
}
