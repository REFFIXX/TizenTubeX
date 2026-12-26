# Installation

TizenTubeX is the Cobalt build for Samsung TVs on **Tizen 6 through Tizen 10**. It installs next to stock YouTube as `ttx2K8m4R9.TizenTubeX`, starts its own proxy on port **8211**, and opens YouTube in a separate Cobalt slot (`com.samsung.tv.cobalt-app-test`).

The app is in the [Tizen Community Packages](https://github.com/Apps2Samsung/tizen-community-packages) catalog. [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) installs that catalog directly.

---

## From the Apps2Samsung catalog

1. On the TV, open **Apps** and enter `12345`.
2. Turn **Developer mode** on, set **Host PC IP** to your computer's address, press **OK**, then restart the TV.
3. Open Apps2Samsung, select the TV, search for **TizenTube**, and open it. In the next window, select **TizenTubeX** and press Install.

The catalog entry is `TizenTubeXCobalt.wgt`, published there as `TizenTubeX.wgt`. Tizen 6 and 7 need nothing else.

On Tizen 8, 9, and 10, install the catalog app first. If it stops with a network or startup error, download [`TizenTubeXStarter.wgt`](https://github.com/REFFIXX/TizenTubeX/releases/latest) and open **TizenTubeX Starter** once. The starter is not part of the community bundle. It wakes the proxy on `:8211`, then you open TizenTubeX.

---

## From a release file

Use **Install a file...** in Apps2Samsung with a package from the [latest release](https://github.com/REFFIXX/TizenTubeX/releases/latest):

| File | Use it when |
|---|---|
| `TizenTubeXCobalt.wgt` | You want the same app the catalog installs. `latest.wgt` is a copy of this file. |
| `TizenTubeXStarter.wgt` | Tizen 8, 9, or 10, and only after Cobalt fails to start on its own. |

If the TV rejects the starter, enable **Force Samsung Certificate** and **Partner Signing** in Apps2Samsung. Launching the other app needs the partner privilege.

The current release does not include a separate old-Tizen or custom-proxy package.

---

## Build locally

```bash
npm run build:wgt
npm test
```

Outputs `release/TizenTubeXCobalt.wgt` and `release/TizenTubeXStarter.wgt`.

---

## Remote

- **Green** opens TizenTubeX Settings, including the Monokai theme, codec and quality choices, the playback HUD, Return YouTube Dislike, and screensaver suppression.
- **Blue** opens playback speed.
- **Red** opens the theme color editor.
- **0–9** jumps to 0%–90% of the current video, and does nothing while a text field is focused.
- **Back** on the startup screen closes the app. During playback it is YouTube's back button.

Sign in with YouTube's QR code or `yt.be/activate`. **Who's watching?** stays available unless you disable it in Settings.

---

## Troubleshooting

- **Network or startup error on Tizen 8, 9, or 10.** Install `TizenTubeXStarter.wgt` and launch **TizenTubeX Starter** so `:8211` answers, then open TizenTubeX.
- **The starter is refused.** Turn on **Force Samsung Certificate** and **Partner Signing**, then install it again.
- **A lookup hangs.** The proxy falls back on its own. To point that fallback at a resolver you choose, set `TTX_FALLBACK_DNS` in the service environment. No public DNS server is hardcoded.
