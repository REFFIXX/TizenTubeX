<p align="center">
  <img src=".github/assets/tizentubex-banner.png" alt="TizenTubeX Banner" width="840" />
</p>

<p align="center">
  <a href="https://github.com/REFFIXX/TizenTubeX/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-FF6188?style=for-the-badge&logo=github&logoColor=FCFCFA&labelColor=221F22" alt="Download Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Samsung%20TV-Tizen%206%20--%2010-78DCE8?style=for-the-badge&logo=samsung&logoColor=FCFCFA&labelColor=221F22" alt="Tizen Support" />
  <img src="https://img.shields.io/badge/Playback-4K%20HDR%20Hardware-FFD866?style=for-the-badge&labelColor=221F22" alt="4K HDR" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-A9DC76?style=for-the-badge&labelColor=221F22" alt="GPL-3.0" />
</p>

<p align="center">
  Ad-free, SponsorBlock-powered YouTube for Samsung Tizen TVs.<br/>
  Built on Samsung's native Cobalt engine for true hardware 4K HDR playback, authentic YouTube TV UI, startup Profiles, and native QR Sign-In.
</p>

---

## Features

| Category | What You Get |
|---|---|
| **Zero Ads & Upsells** | Multi-layer blocking across network requests, Home feed, **Home Refresh**, Subscriptions, Search, Watch Next, Shorts, pre/mid-rolls, and YouTube Premium popups — stays separate from SponsorBlock. |
| **SponsorBlock** | Auto-skip or manual-skip sponsors, intros, outros, interactions, self-promos, and skip directly to video highlights. |
| **Native 4K HDR Playback** | Runs on Samsung's native Cobalt hardware video pipeline with **Codec Lock** (`AV1`, `VP9`, `AVC1`), **Resolution Priority** (never downgrades 4K VP9 to 1080p AV1), **Allow HDR** toggle, and **5.1 Surround Audio** preference. |
| **Authentic UI + Profiles** | Keeps the official YouTube TV look (`#0f0f0f`), startup **"Who's watching?"** profile switcher, and native **QR / Phone Sign-In**, plus an optional **Monokai Pro Dark** theme toggle in Settings. |
| **TV Remote Upgrades** | **Hold OK** for 2× speed, custom seek intervals, **0–9** chapter/percentage jumps, **Auto Frame Rate**, **Resume Remembered Position**, **Playback Info HUD**, **Return YouTube Dislike**, and **Screensaver Suppression**. |
| **Tizen 6 Cold-Boot Fixes** | Dedicated isolated Cobalt instance (`ttx9K4m2P7.TizenTubeX`, installs side-by-side), clock-safe TLS certificates, resilient DNS resolver, voice-search tunneling, offline-safe local script bundle, and **Settings Backup / Restore**. |

---

## Download & Install (Apps2Samsung)

Most users only need **one self-contained app** (`TizenTubeXCobalt.wgt`) — it automatically starts and verifies the proxy on launch, working immediately on first click without needing a TV reboot:

1. Download **`TizenTubeXCobalt.wgt`** from the [**Latest Release**](https://github.com/REFFIXX/TizenTubeX/releases/latest).
2. Enable **Developer Mode** on your Samsung TV:
   - Open **Apps** on the TV and type **`12345`** on your remote.
   - Turn **Developer mode** **On** and set **Host PC IP** to your computer's local IP address.
   - Press **OK**, then hold the TV **Power** button until the TV restarts.
3. Open [**Apps2Samsung**](https://github.com/Apps2Samsung/Apps2Samsung/releases) on your PC and enable both in **Settings**:
   - **Force Samsung Certificate**
   - **Partner Signing**
4. Click **Install a file...** and select **`TizenTubeXCobalt.wgt`** (installs cleanly side-by-side using `ttx2K8m4R9.TizenTubeX`).

> [!IMPORTANT]
> **Which file do I need?**
> - **Tizen 6 / 7 (and below):** Install **only `TizenTubeXCobalt.wgt`**. You do not need the Starter app.
> - **Tizen 8 / 9 / 10 (`TizenTubeXStarter.wgt`):** Install **`TizenTubeXStarter.wgt` ONLY if the main `TizenTubeXCobalt.wgt` does not work on its own**.

---

## TV Remote Controls

| Remote Button | Action |
|---|---|
| **Green** | Open **TizenTubeX Settings** (AdBlock, SponsorBlock, 4K/Codec/HDR, Monokai Theme, Backup/Restore) |
| **Hold OK (during playback)** | Temporarily play at **2× speed** (configurable in Settings) |
| **Blue** | Open **Playback Speed** selector |
| **Red** | Quick Theme Color Editor |
| **0 – 9** | Jump to `0%`–`90%` of the video (automatically disabled while typing in Search) |
| **Hold Back** | Fully close TizenTubeX |

---

## Troubleshooting

- **First time opening the app?** Use YouTube's built-in **Sign in with TV code / QR code** on the startup screen to sync your account and profiles.
- **Tizen 8 / 9 / 10 shows a network/startup error on `TizenTubeXCobalt.wgt`:** Install **`TizenTubeXStarter.wgt`** from the release page and launch **TizenTubeX Starter** to wake the background proxy before opening Cobalt.
- **TV rejects `TizenTubeXStarter.wgt` install:** Make sure **Force Samsung Certificate** and **Partner Signing** are both checked inside Apps2Samsung before installing.
- **Save / move your TizenTubeX config:** Open **TizenTubeX Settings → Backup & Restore Settings** to save or restore your preferences directly on the TV.

---

## Build & Test from Source

Requires [Node.js](https://nodejs.org/):

```bash
npm run build:wgt
npm test
```

Packages are written to `release/TizenTubeXCobalt.wgt` and `release/TizenTubeXStarter.wgt`.

---

## Credits & License

- Forked from [reisxd/TizenTube](https://github.com/reisxd/TizenTube) by Reis Can.
- Maintained and enhanced by [REFFIXX](https://github.com/REFFIXX/TizenTubeX).
- Licensed under the [GNU General Public License v3.0](./LICENSE).
