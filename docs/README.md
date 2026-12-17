# TizenTubeX Installation Guide

TizenTubeX supports Samsung TVs running **Tizen 3.0 (2017) through Tizen 10.0**, with dedicated fixes for **Tizen 6.0+ Cobalt** models such as the **Samsung QN90A (`QE65QN90AATXXC`)**.

TizenTubeX installs **side-by-side** with the stock YouTube app as `ttx2K8m4R9.TizenTubeX`, self-starts and verifies its local proxy on launch, and opens YouTube in its own isolated Cobalt slot (`com.samsung.tv.cobalt-app-test`).

---

## Option A: Install via Apps2Samsung (Recommended)

1. Download **Apps2Samsung** from [Apps2Samsung Releases](https://github.com/Apps2Samsung/Apps2Samsung/releases).
2. Enable **Developer Mode** on your TV:
   - Open **Apps** on your Samsung TV and enter `12345`.
   - Switch **Developer mode** to **On** and enter your PC's local IP under **Host PC IP**.
   - Click **OK**, then hold the Power button until the TV cold-reboots.
3. Open **Apps2Samsung** on your PC, select your TV, open **Settings**, and enable **both**:
   - **Force Samsung Certificate**
   - **Partner Signing**
4. Click **Install a file...** and select:
   - **`TizenTubeXCobalt.wgt`** — **Main standalone app** for Tizen 6.0 and newer (install only this one first; Tizen 6/7 users do not need Starter).
   - **`TizenTubeXStarter.wgt`** — **For Tizen 8 / 9 / 10 ONLY (or only if `TizenTubeXCobalt.wgt` does not work on its own)**; wakes and verifies the local proxy service before launching Cobalt.
   - **`TizenTubeXCobaltCustomProxy.wgt`** — Fallback build if `127.0.0.2:8201` fails and your router resolves `tizentube` to your TV's static IP.
   - **`TizenTubeXOld.wgt`** — Legacy WebView build for Tizen 3.0 – 5.5 (non-Cobalt TVs).

---

## Option B: Build & Test Locally

```bash
npm run build:wgt
npm test
```

Outputs `release/TizenTubeXCobalt.wgt` and `release/TizenTubeXStarter.wgt`, ready for **Apps2Samsung → Install a file...**.

---

## Profiles, Sign-In & Remote Shortcuts

- **Startup Profiles & Sign-In**: Enabled by default (`Who's Watching Menu`). Use YouTube's native **Sign in** screen (QR code / `yt.be/activate`) to link your Google/YouTube profiles.
- **Green Button**: Open **TizenTubeX Settings** (includes optional **Monokai Pro Dark Theme**, codec lock, quality selector, Playback HUD, Return YouTube Dislike, and Screensaver Suppression).
- **Blue Button**: Open **Playback Speed** menu.
- **Red Button**: Quick Theme Color Editor.
- **Number Keys (`0`–`9`)**: Jump to `0%`–`90%` of the current video (disabled while typing in search).

---

## Troubleshooting

- **"A network error has occurred" on Tizen 8 / 9 / 10 (or if `TizenTubeXCobalt.wgt` fails on its own):** Install **`TizenTubeXStarter.wgt`** and launch **TizenTubeX Starter** to wake `:8201` before starting Cobalt.
- **TV refuses `TizenTubeXStarter.wgt` privileges**: Ensure **Force Samsung Certificate** and **Partner Signing** are both enabled in Apps2Samsung (`appmanager.kill` requires Partner level).
- **Optional custom fallback DNS**: If your TV requires a specific fallback DNS server when libc `getaddrinfo` hangs, set `TTX_FALLBACK_DNS` in the service environment (no third-party DNS is hardcoded by default).
