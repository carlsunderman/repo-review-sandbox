#!/usr/bin/env python3
"""Generate a single-provider pi models.json for the review sandbox (F-02).

The reviewer must not see unrelated provider credentials. This script extracts
the one provider named by --spec (provider/model), rewrites its apiKey to the
$REVIEW_API_KEY env interpolation, and writes a minimal models.json.

Prints the resolved API key to stdout (caller passes it via --env-file).
Errors go to stderr with exit 1.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys


def resolve_key(raw: str) -> str:
    if raw.startswith("$"):
        value = os.environ.get(raw[1:])
        if not value:
            sys.exit(f"apiKey references ${raw[1:]} which is not set in this environment")
        return value
    if raw.startswith("!"):
        return subprocess.run(raw[1:], shell=True, capture_output=True, text=True).stdout.strip()
    return raw


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True, help="source pi models.json")
    ap.add_argument("--spec", required=True, help="provider/model")
    ap.add_argument("--out", required=True, help="generated single-provider models.json")
    ap.add_argument("--host-out", help="write the provider baseUrl host here (for the egress allowlist)")
    a = ap.parse_args()

    slash = a.spec.find("/")
    if slash <= 0:
        sys.exit(f"--spec must be provider/model, got: {a.spec}")
    provider = a.spec[:slash]

    with open(a.config, encoding="utf-8") as f:
        providers = json.load(f).get("providers", {})
    entry = providers.get(provider)
    if entry is None:
        sys.exit(f"provider {provider!r} not in {a.config}; available: {', '.join(providers)}")

    key = resolve_key(str(entry.get("apiKey", "")))
    if not key:
        sys.exit(f"provider {provider!r} has no apiKey")

    if a.host_out:
        from urllib.parse import urlparse
        host = urlparse(str(entry.get("baseUrl", ""))).hostname
        if not host:
            sys.exit(f"provider {provider!r} has no parsable baseUrl host for the egress allowlist")
        with open(a.host_out, "w", encoding="utf-8") as f:
            f.write(host + "\n")

    slim = {"providers": {provider: {**entry, "apiKey": "$REVIEW_API_KEY"}}}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(slim, f, indent=1)
    os.chmod(a.out, 0o600)
    print(key)


if __name__ == "__main__":
    main()
