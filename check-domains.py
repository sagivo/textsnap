#!/usr/bin/env python3
"""
Domain availability checker for naming this product (a text-improvement tool).

Detection strategy per TLD (chosen because it's what actually works reliably
from a normal machine):

  .com  -> RDAP   https://rdap.verisign.com/com/v1/
  .app  -> RDAP   https://pubapi.registry.google/rdap/
  .ai   -> RDAP   https://rdap.identitydigital.services/rdap/
  .co   -> WHOIS  whois.registry.co        (no public RDAP)
  .so   -> WHOIS  whois.nic.so             (no public RDAP)

For RDAP, HTTP 404 = available, 200 = taken. For WHOIS we look for the
registry's "not found" markers. Anything ambiguous is reported as 'unknown'
so you can double-check it at a registrar before trusting it.

Usage:
    python3 check-domains.py                  # check the built-in suggestions
    python3 check-domains.py word1 word2      # check your own base names
    python3 check-domains.py --tlds com,ai    # limit which TLDs to check
    python3 check-domains.py --available-only # only show names with a free TLD
"""

import argparse
import re
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

DEFAULT_TLDS = ["so", "app", "co", "com", "ai", "cc", "xyz"]

# RDAP base URLs (HTTP 404 => available, 200 => taken).
RDAP_BASES = {
    "com": "https://rdap.verisign.com/com/v1/domain/",
    "app": "https://pubapi.registry.google/rdap/domain/",
    "ai": "https://rdap.identitydigital.services/rdap/domain/",
    "cc": "https://tld-rdap.verisign.com/cc/v1/domain/",
    "xyz": "https://rdap.centralnic.com/xyz/domain/",
}

# WHOIS registry servers for TLDs without public RDAP.
WHOIS_SERVERS = {
    "co": "whois.registry.co",
    "so": "whois.nic.so",
}

# Some RDAP endpoints (Google's .app) rate-limit aggressively, so we serialize
# requests to those hosts with a minimum spacing between calls.
THROTTLE_MIN_INTERVAL = {"app": 0.7}
_throttle_locks = {tld: threading.Lock() for tld in THROTTLE_MIN_INTERVAL}
_throttle_last = {tld: 0.0 for tld in THROTTLE_MIN_INTERVAL}

WHOIS_AVAILABLE_MARKERS = [
    r"no object found",
    r"domain not found",
    r"not found",
    r"no match",
    r"does not exist",
    r"no data found",
    r"available for registration",
]
WHOIS_TAKEN_MARKERS = [
    r"creation date",
    r"registrar:",
    r"domain status:",
    r"name server:",
    r"registry domain id",
]

# Curated base names that fit an "improve your text" product.
SUGGESTIONS = [
    "improvemytext", "textimprover", "bettertext", "fixmytext", "polishtext",
    "refinetext", "cleartext", "sharptext", "smoothtext", "crisptext",
    "tidytext", "lucidtext", "fluenttext", "wordpolish",
    "textly", "wordly", "phrasly", "rewordly", "rephrasr", "scribely",
    "polishly", "draftly", "penly", "inkly", "quilly", "textwise", "wordwise",
    "proza", "prosa", "wordsmith", "saywell", "wellsaid", "fluently", "refyne",
    "quill", "lucid",
]

GREEN = "\033[92m"
RED = "\033[91m"
YELLOW = "\033[93m"
DIM = "\033[2m"
BOLD = "\033[1m"
RESET = "\033[0m"


def _rdap_status_code(url: str, timeout: int) -> str:
    try:
        out = subprocess.run(
            ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}",
             "--max-time", str(timeout),
             "-H", "Accept: application/rdap+json", url],
            capture_output=True, text=True, timeout=timeout + 3,
        )
        return out.stdout.strip()
    except Exception:  # noqa: BLE001
        return ""


def check_rdap(domain: str, tld: str, base: str, timeout: int = 12, retries: int = 4) -> str:
    # Use curl (system trust store) rather than urllib, which can fail on
    # SSL verification behind proxies/MITM. HTTP 404 => available, 200 => taken.
    url = base + domain
    interval = THROTTLE_MIN_INTERVAL.get(tld)
    for attempt in range(retries):
        if interval:  # serialize + space out calls to rate-limited hosts
            with _throttle_locks[tld]:
                wait = interval - (time.monotonic() - _throttle_last[tld])
                if wait > 0:
                    time.sleep(wait)
                code = _rdap_status_code(url, timeout)
                _throttle_last[tld] = time.monotonic()
        else:
            code = _rdap_status_code(url, timeout)

        if code == "404":
            return "available"
        if code == "200":
            return "taken"
        if code == "429":
            time.sleep(1.5 * (attempt + 1))  # backoff then retry
            continue
        return "unknown"
    return "rate_limited"


def check_whois(domain: str, server: str, timeout: int = 15) -> str:
    try:
        out = subprocess.run(
            ["whois", "-h", server, domain],
            capture_output=True, text=True, timeout=timeout,
        )
        text = (out.stdout + "\n" + out.stderr).lower()
    except Exception:  # noqa: BLE001
        return "unknown"
    if any(re.search(p, text) for p in WHOIS_AVAILABLE_MARKERS):
        return "available"
    if any(re.search(p, text) for p in WHOIS_TAKEN_MARKERS):
        return "taken"
    return "unknown"


def check(domain: str, tld: str) -> tuple[str, str]:
    if tld in RDAP_BASES:
        return domain, check_rdap(domain, tld, RDAP_BASES[tld])
    if tld in WHOIS_SERVERS:
        return domain, check_whois(domain, WHOIS_SERVERS[tld])
    return domain, "unknown"


def label(status: str) -> str:
    return {
        "available": f"{GREEN}AVAILABLE{RESET}",
        "taken": f"{RED}taken    {RESET}",
        "rate_limited": f"{YELLOW}rate-lmt {RESET}",
        "unknown": f"{YELLOW}unknown  {RESET}",
    }[status]


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("names", nargs="*", help="Base names (default: built-in suggestions)")
    parser.add_argument("--tlds", default=",".join(DEFAULT_TLDS), help="Comma-separated TLDs")
    parser.add_argument("--workers", type=int, default=10, help="Parallel lookups (default: 10)")
    parser.add_argument("--available-only", action="store_true", help="Only show names with a free TLD")
    args = parser.parse_args()

    bases = args.names if args.names else SUGGESTIONS
    tlds = [t.strip().lstrip(".") for t in args.tlds.split(",") if t.strip()]

    jobs = [(f"{b}.{t}", t) for b in bases for t in tlds]
    print(f"{BOLD}Checking {len(jobs)} domains ({len(bases)} names x {len(tlds)} TLDs)...{RESET}\n")

    results: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(check, d, t): d for d, t in jobs}
        for fut in as_completed(futures):
            domain, status = fut.result()
            results[domain] = status

    header = f"{'name':<16} " + " ".join(f".{t:<8}" for t in tlds)
    print(BOLD + header + RESET)
    print(DIM + "-" * len(header) + RESET)

    fully_available = []
    partial = []
    for base in bases:
        statuses = {t: results.get(f"{base}.{t}", "unknown") for t in tlds}
        free = [t for t in tlds if statuses[t] == "available"]
        if args.available_only and not free:
            continue
        row = f"{base:<16} " + " ".join(f"{label(statuses[t]):<18}" for t in tlds)
        print(row)
        if free and len(free) == len(tlds):
            fully_available.append(base)
        elif free:
            partial.append((base, free))

    if fully_available:
        print(f"\n{GREEN}{BOLD}Available across ALL requested TLDs:{RESET}")
        for name in fully_available:
            print(f"  {GREEN}{name}{RESET}")
    if partial:
        print(f"\n{BOLD}Partially available (some TLDs free):{RESET}")
        for name, free in sorted(partial, key=lambda x: -len(x[1])):
            tags = ", ".join(f"{GREEN}{name}.{t}{RESET}" for t in free)
            print(f"  {name:<16} {tags}")
    if not fully_available and not partial:
        print(f"\n{YELLOW}Nothing came back clearly available. Try different base names.{RESET}")

    print(f"\n{DIM}Best-effort results. Verify 'unknown'/'rate-lmt' at a registrar before buying.{RESET}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
