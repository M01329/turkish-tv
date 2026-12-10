# Türk TV

- `turkish-tv.m3u` — the channel list (checked and fixed automatically every day at 02:00 by the bot in `bot/`).
  Playlist link: https://raw.githubusercontent.com/M01329/turkish-tv/main/turkish-tv.m3u
- `tizen-app/` — the Samsung TV app. Install guide: [tizen-app/INSTALL.md](tizen-app/INSTALL.md)

## Playlist bot (Claude)

A GitHub Actions workflow (`.github/workflows/check-playlist.yml`) runs Claude (model `claude-fable-5-2`, set at the top of the file) every day at 02:00 (Amsterdam time; 03:00 in summer). Claude:

1. tests every stream in `turkish-tv.m3u` with `bot/check_playlist.py probe` (the playlist and its first video part must load);
2. compares each one with iptv-org's daily-checked Turkish list;
3. replaces a broken or dropped link with the best iptv-org link for the same channel that really works. It prefers the broadcaster's own servers and never uses geo-blocked links, pirate relays or IP-address links;
4. commits the fix (and copies it to `tizen-app/playlist.m3u`);
5. opens a **Broken channels** issue when a channel has no working replacement, and closes it once everything works again.

**Setup (once):** add your Anthropic API key as a repository secret named `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions → New repository secret). Get a key at https://console.anthropic.com.

Run it by hand: **Actions → Check playlist (Claude) → Run workflow**.
