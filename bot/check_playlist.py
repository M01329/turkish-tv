#!/usr/bin/env python3
"""Daily playlist bot for turkish-tv.m3u.

For every channel in our playlist:
  1. Test our current stream URL (does the playlist load, and does its first
     video variant load?).
  2. Look the channel up by tvg-id in iptv-org's Turkish list
     (iptv-org's own bot health-checks that list every day).
  3. If our URL is broken, or iptv-org has dropped it, try the other iptv-org
     URLs for the same tvg-id, best first, and switch to the first one that
     really works. If none works, keep the old line and report it.

Only the URL lines change. Channel names, tvg-ids, groups, order and the
#EXTM3U header stay exactly as they are. No channels are ever added.

Uses only the Python standard library. Exit code is 0 even when channels are
dead, so the workflow can still commit the fixes it did find.
"""

import ipaddress
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

REFERENCE_URL = "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/tr.m3u"
USER_AGENT = (
    "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Version/6.0 TV Safari/537.36"
)
TIMEOUT = 15

# Broadcaster-owned servers / CDNs, preferred when choosing a replacement.
PREFERRED_HOSTS = (
    "medya.trt.com.tr", "live.trt.com.tr", "turknet.ercdn.net", "ercdn.net",
    "daioncdn.net", "mncdn.com", "mediatriple.net", "powerapp.com.tr",
    "tjk.org", "duhnet.tv", "netmedya.net",
)
# Never use these (pirate relays and the like).
BLOCKED_PATTERNS = (
    "workers.dev", "vavoo", "raw.githubusercontent.com", "onrender.com",
    "githubusercontent", "pastebin",
)


# ---------------------------------------------------------------- parsing

def parse_extinf(line):
    attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', line))
    name = line.rsplit(",", 1)[-1].strip() if "," in line else ""
    return attrs, name


def parse_reference(text):
    """Return {tvg_id: [entry, ...]} from iptv-org's m3u.

    entry = {"url", "name", "geo", "not247", "height", "needs_opts"}
    """
    out = {}
    extinf, opts = None, False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXTINF"):
            extinf, opts = line, False
        elif line.startswith("#EXTVLCOPT") or line.startswith("#KODIPROP"):
            opts = True
        elif line.startswith("#"):
            continue
        elif extinf:
            attrs, name = parse_extinf(extinf)
            tid = attrs.get("tvg-id", "")
            m = re.search(r"\((\d+)p\)", name)
            out.setdefault(tid, []).append({
                "url": line,
                "name": name,
                "geo": "[Geo-blocked]" in name,
                "not247": "[Not 24/7]" in name,
                "height": int(m.group(1)) if m else 0,
                "needs_opts": opts,  # needs a custom user-agent/referrer
            })
            extinf, opts = None, False
    return out


# ---------------------------------------------------------------- rules

def strip_query(url):
    return url.split("?", 1)[0]


def is_acceptable(entry):
    url = entry["url"]
    if entry["geo"] or entry["needs_opts"]:
        return False
    low = url.lower()
    if not low.startswith(("http://", "https://")):
        return False
    if any(p in low for p in BLOCKED_PATTERNS):
        return False
    parsed = urllib.parse.urlsplit(url)
    if parsed.username or parsed.password or "@" in parsed.netloc:
        return False
    if re.search(r"(user(name)?|pass(word)?)=", low):
        return False
    try:
        ipaddress.ip_address(parsed.hostname or "")
        return False  # bare IP address
    except ValueError:
        pass
    return True


def rank(entry):
    host = (urllib.parse.urlsplit(entry["url"]).hostname or "").lower()
    preferred = any(host.endswith(h) for h in PREFERRED_HOSTS)
    return (
        0 if preferred else 1,
        1 if entry["not247"] else 0,
        0 if entry["url"].lower().startswith("https://") else 1,
        -entry["height"],
    )


# ---------------------------------------------------------------- probing

def fetch(url, limit=262144):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.status, resp.geturl(), resp.read(limit)


def probe(url):
    """True if the HLS playlist loads and its first variant/segment loads."""
    try:
        status, final_url, body = fetch(url)
        text = body.decode("utf-8", "replace")
        if status != 200 or "#EXTM3U" not in text:
            return False
        lines = [l.strip() for l in text.splitlines()]
        uris = [l for l in lines if l and not l.startswith("#")]
        if not uris:
            return False
        nxt = urllib.parse.urljoin(final_url, uris[0])
        if "#EXT-X-STREAM-INF" in text:
            # master playlist: the variant playlist must also load
            status2, _, body2 = fetch(nxt)
            return status2 == 200 and b"#EXTM3U" in body2
        # media playlist: first segment must answer
        status2, _, _ = fetch(nxt, limit=1024)
        return status2 in (200, 206)
    except Exception:
        return False


# ---------------------------------------------------------------- main

def main():
    # Probe mode, used by the Claude workflow:
    #   python3 bot/check_playlist.py probe URL [URL ...]  -> "OK url" / "FAIL url"
    if len(sys.argv) > 2 and sys.argv[1] == "probe":
        urls = sys.argv[2:]
        with ThreadPoolExecutor(max_workers=12) as pool:
            for url, ok in zip(urls, pool.map(probe, urls)):
                print(("OK   " if ok else "FAIL ") + url)
        return 0

    playlist_path = sys.argv[1] if len(sys.argv) > 1 else "turkish-tv.m3u"
    reference_src = os.environ.get("REFERENCE_FILE")

    if reference_src:
        with open(reference_src, encoding="utf-8") as f:
            ref_text = f.read()
    else:
        _, _, body = fetch(REFERENCE_URL, limit=10_000_000)
        ref_text = body.decode("utf-8")
    reference = parse_reference(ref_text)
    if sum(len(v) for v in reference.values()) < 50:
        print("Reference list looks empty or broken; not changing anything.")
        return 1

    with open(playlist_path, encoding="utf-8") as f:
        lines = f.read().splitlines()

    # (index of URL line, tvg-id, channel name)
    channels = []
    for i, line in enumerate(lines):
        if line.startswith("#EXTINF") and i + 1 < len(lines):
            attrs, name = parse_extinf(line)
            channels.append((i + 1, attrs.get("tvg-id", ""), name))

    current_urls = [lines[i] for i, _, _ in channels]
    with ThreadPoolExecutor(max_workers=12) as pool:
        current_ok = list(pool.map(probe, current_urls))

    changed, dead, kept = [], [], []
    for (idx, tid, name), ok in zip(channels, current_ok):
        url = lines[idx]
        entries = reference.get(tid, [])
        ref_urls = {strip_query(e["url"]) for e in entries}
        listed = strip_query(url) in ref_urls

        if ok and listed:
            kept.append(name)
            continue

        reason = "stream not loading" if not ok else "dropped from iptv-org list"
        candidates = sorted(
            (e for e in entries
             if is_acceptable(e) and strip_query(e["url"]) != strip_query(url)),
            key=rank,
        )
        replacement = next((e["url"] for e in candidates if probe(e["url"])), None)

        if replacement:
            lines[idx] = replacement
            changed.append({"name": name, "reason": reason, "old": url, "new": replacement})
        elif ok:
            # Still works, just no longer listed: keep it, nothing better found.
            kept.append(name)
        else:
            dead.append({"name": name, "url": url})

    with open(playlist_path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    # ---- report
    report = ["## Turkish TV playlist check", ""]
    report.append(f"{len(channels)} channels checked: {len(kept)} OK, "
                  f"{len(changed)} fixed, {len(dead)} broken with no working replacement.")
    if changed:
        report += ["", "### Fixed"]
        report += [f"- **{c['name']}** ({c['reason']}): `{c['old']}` → `{c['new']}`" for c in changed]
    if dead:
        report += ["", "### Not working, no replacement found"]
        report += [f"- **{d['name']}**: `{d['url']}`" for d in dead]
    text = "\n".join(report)
    print(text)

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")
    with open(os.environ.get("RESULT_FILE", "bot-result.json"), "w", encoding="utf-8") as f:
        json.dump({"changed": changed, "dead": dead, "report": text}, f, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
