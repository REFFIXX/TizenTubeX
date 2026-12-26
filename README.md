<p align="center">
  <img src=".github/assets/tizentubex-banner.png" alt="TizenTubeX — Defense-in-Depth Ad-Free 4K HDR YouTube for Samsung Tizen TVs" width="880" />
</p>

<p align="center">
  <a href="https://github.com/REFFIXX/TizenTubeX/releases/latest">
    <img src="https://img.shields.io/badge/Release-v2.0.1-FF6188?style=for-the-badge&logo=github&logoColor=FCFCFA&labelColor=221F22" alt="Latest release v2.0.1" />
  </a>
  <a href="https://github.com/Apps2Samsung/tizen-community-packages">
    <img src="https://img.shields.io/badge/Apps2Samsung-Community%20Catalog-78DCE8?style=for-the-badge&logo=samsung&logoColor=FCFCFA&labelColor=221F22" alt="Available in the Tizen Community Packages catalog" />
  </a>
  <img src="https://img.shields.io/badge/Samsung%20TV-Tizen%206%20--%2010-FFD866?style=for-the-badge&labelColor=221F22" alt="Samsung TV Tizen 6 through 10" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-A9DC76?style=for-the-badge&labelColor=221F22" alt="GPL-3.0 License" />
</p>

<p align="center">
  <strong>Zero ads. Zero sponsors. Hardware 4K HDR. Built for Samsung TVs.</strong><br />
  TizenTubeX installs right beside stock YouTube, keeps the native YouTube TV interface, and signs in with your normal QR code.
</p>

---

## Quick Start

The easiest way to install TizenTubeX is through [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) using the [Tizen Community Packages](https://github.com/Apps2Samsung/tizen-community-packages) catalog — no manual downloads needed.

1. On your TV, open **Apps** and type **`12345`** on the remote.
2. Turn **Developer mode** ON, enter your computer's IP under **Host PC IP**, press **OK**, and restart the TV.
3. Open **Apps2Samsung**, select your TV, search for **TizenTube**, open it, pick **TizenTubeX**, and click **Install**.

TizenTubeX installs side-by-side with stock YouTube as `ttx2K8m4R9.TizenTubeX` and automatically starts its own local proxy on port `8211` when launched.

| TV Version | What to Install |
| :--- | :--- |
| **Tizen 6 & 7** | Catalog app only (**TizenTubeX**). You're done! |
| **Tizen 8, 9 & 10** | Catalog app — plus **TizenTubeX Starter** only if Cobalt doesn't start automatically. |

<details>
<summary><strong>Manual install from a <code>.wgt</code> release file</strong></summary>

Download from the [latest release](https://github.com/REFFIXX/TizenTubeX/releases/latest) and use **Install a file...** in Apps2Samsung:

- **`TizenTubeXCobalt.wgt`** — the main app (same package as the catalog). `latest.wgt` is an identical copy.
- **`TizenTubeXStarter.wgt`** — only for **Tizen 8+** if Cobalt fails to open on its own.

If your TV rejects the starter, enable **Force Samsung Certificate** and **Partner Signing** in Apps2Samsung (launching another app requires the partner privilege).

</details>

---

## What Makes TizenTubeX Different

### Defense-in-Depth Ad Blocking
Instead of relying on a single filter, TizenTubeX blocks ads at **every layer** of the stack:

| Layer | How It Stops Ads |
| :--- | :--- |
| **Proxy Network Rules** | Drops ad domains (`doubleclick.net`, `googlesyndication.com`, `ads.youtube.com`, `ad.youtube.com`, `ads.google.com`, `imasdk.googleapis.com`, etc.), blocks ad-tracking paths (`/api/stats/ads`, `/pagead/`, `/ptracking`, `/get_midroll_info`, `/pcs/activeview`, `/youtubei/v1/ad_`), and stubs `/youtubei/v1/player/ad_break` to `{}` — while keeping BotGuard/PO-token (`jnn-pa.googleapis.com`) and Watch History working. |
| **Proxy JSON Stripping** | Strips ad placements, ad slots, `adBreak*Params`, Shorts ads, enforcement messages, ad renderers, and `Sponsored` badges directly inside the proxy on `/youtubei/v1/player`, `/next`, `/browse`, `/search`, `/reel/reel_watch_sequence`, and `/get_watch` *before* YouTube sees them (4 MB safety cap; untouched bytes pass straight through when clean). |
| **Client-Side Interception** | Hooks `JSON.parse`, `Response.prototype.json`, `window._yttv[*].JSON.parse`, and `JSON.stringify` (`isInlinePlaybackNoAd: true`) to remove 35 ad renderers, Premium upsell dialogs, Shorts ads, and `Sponsored` badges across `contents`, continuations, `actions`, `entries`, `header`, `engagementPanels`, and `onResponseReceivedCommands`. |
| **Player Ad-Skipper Safety Net** | If a server-side stitched ad (SSAI) or brand-new ad format ever slips into playback, `adSkipper.js` immediately mutes, triggers skip, fast-forwards finite ads, and restores your original mute state when the video resumes. |
| **Legacy WebView Parity** | The fallback proxy on port `8210` enforces the exact same ad domain/path blocks, `ad_break` stubbing, and JSON ad stripping as the Cobalt proxy on port `8211`. |

### SponsorBlock & DeArrow
- **Auto-skip or manual-skip** sponsors, intros, outros, self-promotions, interaction reminders, previews, non-music sections, and filler segments.
- **Jump to Highlight** button right in the player controls.
- **Instant Undo** — press **Back** within 4.5 seconds of an auto-skip to rewind right back.
- **Time saved** — the SponsorBlock settings show how many segments were skipped and how much time that saved.
- **DeArrow** replaces clickbait titles (and optionally thumbnails) using cached community data.

### Picture, Audio & Playback
- **Hardware 4K HDR** powered by Samsung's native Cobalt engine.
- **Codec & Quality Control** — choose preferred resolution (`Best`, `Auto`, `2160p` down to `144p`), codec (`VP9`, `AV1`, `H.264`, or `Any`), resolution-vs-codec priority, HDR toggle, and optional **5.1 Dolby (EC-3)** surround audio.
- **Playback Info HUD** — brief toast showing resolution, FPS, HDR, and codec when a video starts.
- **Auto Frame Rate** (when supported by the Cobalt host bridge) with configurable pause delay.
- **Sleep Timer** — pause after 15 to 120 minutes, or when the current video ends. Find it in the player's settings menu or under Video Player Settings.
- **Resume Position Fix** — remembers where you left off even when opening stale Home tiles.
- **Queue, Mini Player / PiP, Chapters, Subtitle Persistence & More Languages** (32 UI locales bundled, including English, Danish, German, Spanish, French, Japanese, and more).

### Built for Living-Room Reliability
- **Cold-Boot Ready (1970 Clock Fix)** — YouTube still boots cleanly even when a Samsung TV powers on with its clock stuck in 1970. Certificates clamp `notBefore` to Unix epoch `0` and automatically regenerate and persist once NTP syncs.
- **Rock-Solid Phone Casting** — Fixed handshake timeout handling in the Tizen Node `< 13` HTTPS client so casting long-poll connections stay open instead of dropping every 15 seconds.
- **Screensaver Suppression** — Automatically disables Samsung's TV screensaver during active playback and restores it on pause or exit.
- **Return YouTube Dislike** — Displays community dislike counts right on the player button.
- **Monokai Pro Dark Theme & Turbo Scroll Mode** — Optional sleek dark palette plus a zero-transition GPU mode for silky 60 fps browsing.
- **Settings Backup, Restore & Diagnostics** — Save/restore your config directly through the local proxy, and inspect proxy health, hardware decoders (`AV1`, `VP9`, `HEVC`, `H.264`, `EC-3`, `Opus`), and API reachability from inside Settings.
- **Full Who's Watching? & QR Sign-In** — Keep your profiles, or toggle profile prompts on startup/exit in Settings.

---

## How It Works

```text
Samsung TV Remote / YouTube TV UI (Cobalt)
                │
                ▼
     Local Proxy (:8211)  ──► Blocks ad domains & paths
                │         ──► Stubs /youtubei/v1/player/ad_break
                │         ──► Strips ads from /youtubei/v1/* JSON
                │         ──► Injects TizenTubeX userscript into /tv
                ▼
   YouTube TV + TizenTubeX Mods
     ├── adblock.js + adSkipper.js (client stripping + SSAI fallback)
     ├── SponsorBlock + DeArrow + Return YouTube Dislike
     └── 4K HDR / Codec picker, HUD, Theme, Speed, Resume & Diagnostics
```

---

## Samsung Remote Controls

| Button | Action |
| :--- | :--- |
| **Green** | Open **TizenTubeX Settings** (ad block, SponsorBlock, quality/codec, theme, backup, diagnostics) |
| **Blue** | Open **Playback Speed** selector (customizable increments + `1.0001x` stutter fix) |
| **Red** | Open **Theme Color Editor** |
| **Hold OK** | Temporarily speed up playback (default `2x`, customizable) while watching |
| **0 – 9** | Jump to `0%`–`90%` of the video (automatically ignored inside Search and text inputs) |
| **Left / Right** | Configurable seek interval (`5s`–`60s`) when the progress bar is focused |
| **Back** | Closes the startup splash screen; undoes a SponsorBlock auto-skip within 4.5 s; normal Back otherwise |

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **Signing in** | Use YouTube's built-in QR code or `yt.be/activate`. Profiles stay on **Who's watching?** unless turned off in Settings. |
| **Tizen 8, 9, or 10 stops before YouTube opens** | Install `TizenTubeXStarter.wgt`, open **TizenTubeX Starter** to wake the proxy on `:8211`, then launch TizenTubeX. |
| **Starter fails to install** | Turn on **Force Samsung Certificate** and **Partner Signing** in Apps2Samsung, then reinstall. |
| **DNS lookup hangs on TV** | The proxy falls back automatically. To specify your own resolver, set `TTX_FALLBACK_DNS` in the service environment. |
| **Check health or move settings** | Press **Green** → **Diagnostics** or **Backup & Restore**. |

More details live in the [installation guide](docs/README.md).

---

## Build from Source

Requires [Node.js](https://nodejs.org/).

```bash
npm test
npm run build:wgt
```

Packages are written to:
- `release/TizenTubeXCobalt.wgt` (and `release/latest.wgt`)
- `release/TizenTubeXStarter.wgt`

---

## Credits & License

Forked from [TizenTube](https://github.com/reisxd/TizenTube) by Reis Can and maintained by [REFFIXX](https://github.com/REFFIXX). Distributed via [Tizen Community Packages](https://github.com/Apps2Samsung/tizen-community-packages) for Apps2Samsung.

Licensed under the [GNU General Public License v3.0](./LICENSE).
