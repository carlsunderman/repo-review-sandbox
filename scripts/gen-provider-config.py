#!/usr/bin/env python3
"""Generate a single-provider pi models.json for the review sandbox (F-02).

The reviewer must not see unrelated provider credentials. This script extracts
the one provider named by --spec (provider/model), copies only an allowlisted
field set, rewrites its apiKey to the $REVIEW_API_KEY env interpolation, and
writes a minimal models.json.

Prints the resolved API key to stdout (caller passes it via --env-file).
Errors go to stderr with exit 1.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

SECRET_NAME = re.compile(r"auth|token|key|secret", re.I)
BEARER_VALUE = re.compile(r"Bearer\s+\S+", re.I)
PREFIX_TOKEN = re.compile(r"(?:sk-|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_\-]{8,}")
OPAQUE_TOKEN = re.compile(r"[A-Za-z0-9+/=_-]{32,}")


def refuse_commands(value: object, path: str) -> None:
    if isinstance(value, str) and value.startswith("!"):
        sys.exit(f"refusing to run !command at {path}: shell execution is disabled")
    if isinstance(value, dict):
        for key, child in value.items():
            refuse_commands(child, f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            refuse_commands(child, f"{path}[{index}]")


def resolve_key(raw: str) -> str:
    if raw.startswith("!"):
        sys.exit("refusing to run !command for apiKey: shell execution is disabled")
    if raw.startswith("$"):
        value = os.environ.get(raw[1:])
        if not value:
            sys.exit(f"apiKey references ${raw[1:]} which is not set in this environment")
        return value
    return raw


def env_token_in(value: str) -> bool:
    for name, env_value in os.environ.items():
        if SECRET_NAME.search(name) and len(env_value) >= 8 and env_value in value:
            return True
    return False


def looks_like_token(value: str) -> bool:
    if env_token_in(value):
        return True
    if BEARER_VALUE.search(value):
        return True
    if PREFIX_TOKEN.search(value):
        return True
    return OPAQUE_TOKEN.fullmatch(value.strip()) is not None


def filter_headers(raw: object) -> dict[str, object]:
    if not isinstance(raw, dict):
        return {}
    kept: dict[str, object] = {}
    for name, value in raw.items():
        if SECRET_NAME.search(str(name)):
            continue
        if isinstance(value, str) and looks_like_token(value):
            continue
        kept[str(name)] = value
    return kept


def slim_entry(entry: dict[str, object]) -> dict[str, object]:
    copied: dict[str, object] = {"apiKey": "$REVIEW_API_KEY"}
    for field in ("baseUrl", "api", "models"):
        if field in entry:
            copied[field] = entry[field]
    headers = filter_headers(entry.get("headers"))
    if headers:
        copied["headers"] = headers
    return copied


JSONC_SCRIPT = Path(__file__).resolve().parent / "lib" / "jsonc.mjs"


def load_provider_config(config_path: str) -> dict[str, object]:
    try:
        result = subprocess.run(
            ["node", str(JSONC_SCRIPT), config_path],
            check=True,
            capture_output=True,
            text=True,
        )
    except subprocess.CalledProcessError as error:
        detail = (error.stderr or "").strip() or str(error)
        sys.exit(f"could not parse provider config {config_path}: {detail}")
    except OSError as error:
        sys.exit(f"could not run JSONC parser for {config_path}: {error}")

    try:
        config = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        sys.exit(f"could not parse provider config {config_path}: {error}")
    if not isinstance(config, dict):
        sys.exit(f"provider config {config_path} must contain a JSON object")
    return config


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

    config = load_provider_config(a.config)
    providers = config.get("providers", {})
    if not isinstance(providers, dict):
        sys.exit(f"provider config {a.config} field 'providers' must be an object")
    entry = providers.get(provider)
    if entry is None:
        sys.exit(f"provider {provider!r} not in {a.config}; available: {', '.join(providers)}")
    if not isinstance(entry, dict):
        sys.exit(f"provider {provider!r} is not an object")

    refuse_commands(entry, provider)
    key = resolve_key(str(entry.get("apiKey", "")))
    if not key:
        sys.exit(f"provider {provider!r} has no apiKey")

    if a.host_out:
        host = urlparse(str(entry.get("baseUrl", ""))).hostname
        if not host:
            sys.exit(f"provider {provider!r} has no parsable baseUrl host for the egress allowlist")
        with open(a.host_out, "w", encoding="utf-8") as f:
            f.write(host + "\n")

    slim = {"providers": {provider: slim_entry(entry)}}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(slim, f, indent=1)
    os.chmod(a.out, 0o600)
    print(key)


if __name__ == "__main__":
    main()
