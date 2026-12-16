// Shared provider-host classifier (M-08, partial - standalone module).
//
// ONE implementation for "what is the provider baseUrl host?". Both entry
// points adopt it in the integration task. The three current duplicate
// implementations to be migrated here are:
//   - mcp/server.ts (buildEntry / applyEgressAllowlist):
//       new URL(baseUrl).hostname, bracket strip, net.isIP, /32 vs /128
//   - scripts/review.sh:
//       python3 ipaddress.ip_address + `case "$HOST" in *:*) PREFIX=128`
//   - scripts/gen-provider-config.py:
//       urlparse(baseUrl).hostname -> host-out
//
// Node built-ins only. ESM. No CLI.

import { isIP } from "node:net";

function invalid() {
  return { kind: "invalid", normalized: "" };
}

function isValidHostname(name) {
  if (name.length === 0 || name.length > 253) return false;
  return name.split(".").every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
  );
}

/**
 * Classify the host part of a provider baseUrl.
 *
 * @param {unknown} raw
 * @returns {{ kind: "ipv4" | "ipv6" | "hostname" | "invalid", normalized: string }}
 */
export function classifyHost(raw) {
  if (typeof raw !== "string") return invalid();
  let host = raw.trim();
  if (host === "") return invalid();

  // Optional CIDR suffix: only a host route is accepted (/32 for IPv4, /128
  // for IPv6). A wider prefix (e.g. /24) is rejected rather than widened.
  let prefix = null;
  const slash = host.lastIndexOf("/");
  if (slash !== -1) {
    const netmask = host.slice(slash + 1);
    host = host.slice(0, slash);
    if (!/^\d{1,3}$/.test(netmask)) return invalid();
    prefix = Number(netmask);
    if (host === "") return invalid();
  }

  // Bracketed IPv6 literal, e.g. [fd00::1] (a URL.hostname keeps brackets).
  if (host.startsWith("[") || host.endsWith("]")) {
    if (!(host.startsWith("[") && host.endsWith("]"))) return invalid();
    host = host.slice(1, -1);
    if (host === "" || host.includes("[") || host.includes("]")) return invalid();
  }

  // Any string with a colon is an IPv6 literal or invalid; never a hostname.
  if (host.includes(":")) {
    if (isIP(host) !== 6) return invalid();
    if (prefix !== null && prefix !== 128) return invalid();
    let canonical;
    try {
      // WHATWG URL serializer yields the canonical (lowercase, compressed)
      // IPv6 form; it throws for zone ids (fe80::1%eth0), which are not
      // valid allowlist entries.
      canonical = new URL(`http://[${host}]/`).hostname.slice(1, -1);
    } catch {
      return invalid();
    }
    return { kind: "ipv6", normalized: canonical };
  }

  if (isIP(host) === 4) {
    if (prefix !== null && prefix !== 32) return invalid();
    return { kind: "ipv4", normalized: host };
  }

  // Dotted-numeric but rejected by isIP (010.0.0.1, 10.0.0.999): invalid
  // address, not a hostname.
  if (/^\d+(\.\d+)+$/.test(host)) return invalid();

  // CIDR on a hostname is meaningless.
  if (prefix !== null) return invalid();

  const hostname = host.toLowerCase();
  if (!isValidHostname(hostname)) return invalid();
  return { kind: "hostname", normalized: hostname };
}

/**
 * CIDR line to append to docker/egress/allow-nets.txt for a provider host:
 * "<ipv4>/32" or "<canonical-ipv6>/128"; null for hostnames and invalid input.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function allowNetsEntry(raw) {
  const { kind, normalized } = classifyHost(raw);
  if (kind === "ipv4") return `${normalized}/32`;
  if (kind === "ipv6") return `${normalized}/128`;
  return null;
}
