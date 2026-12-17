<p align="center">
  <img src=".github/assets/tizentubex-banner.png" alt="TizenTubeX" width="840" />
</p>

<p align="center">
  <a href="https://github.com/Apps2Samsung/tizen-community-packages">
    <img src="https://img.shields.io/badge/Apps2Samsung-Community%20Catalog-78DCE8?style=for-the-badge&logo=samsung&logoColor=FCFCFA&labelColor=221F22" alt="In the Tizen Community Packages catalog" />
  </a>
  <a href="https://github.com/REFFIXX/TizenTubeX/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-FF6188?style=for-the-badge&logo=github&logoColor=FCFCFA&labelColor=221F22" alt="Download the latest release" />
  </a>
  <img src="https://img.shields.io/badge/Samsung%20TV-Tizen%206%20--%2010-FFD866?style=for-the-badge&labelColor=221F22" alt="Tizen 6 through 10" />
  <img src="https://img.shields.io/badge/License-GPL--3.0-A9DC76?style=for-the-badge&labelColor=221F22" alt="GPL-3.0" />
</p>

<p align="center">
  Ad-free YouTube for Samsung Tizen TVs, with SponsorBlock and hardware 4K HDR.<br/>
  It sits next to the stock YouTube app, keeps the YouTube TV interface, and signs in with the normal QR code.
</p>

---

## Install

TizenTubeX is in the [Tizen Community Packages](https://github.com/Apps2Samsung/tizen-community-packages) catalog that [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) installs from. Search for **TizenTube**, select it, then choose **TizenTubeX** in the window that opens. You do not need to download a `.wgt` first.

1. On the TV, open **Apps** and enter `12345`.
2. Turn **Developer mode** on, set **Host PC IP** to your computer's address, press **OK**, then restart the TV.
3. Open Apps2Samsung, select the TV, search for **TizenTube**, and open it. In the next window, select **TizenTubeX** and press Install.

The catalog package is the Cobalt app. It installs beside stock YouTube as `ttx2K8m4R9.TizenTubeX` and starts its own proxy when you open it.

| TV | What to install |
|---|---|
| **Tizen 6 and 7** | The catalog app only. |
| **Tizen 8, 9, and 10** | The catalog app first. If it stops on a network or startup error, also install [`TizenTubeXStarter.wgt`](https://github.com/REFFIXX/TizenTubeX/releases/latest) and open **TizenTubeX Starter** once. The starter is not in the community bundle. |

### Install a file yourself

From the [latest release](https://github.com/REFFIXX/TizenTubeX/releases/latest), use **Install a file...** in Apps2Samsung:

- `TizenTubeXCobalt.wgt` is the same app the catalog installs. `latest.wgt` is a copy of it.
- `TizenTubeXStarter.wgt` is only for Tizen 8 and newer, and only when Cobalt does not start on its own.

If the TV rejects the starter, turn on **Force Samsung Certificate** and **Partner Signing** in Apps2Samsung. The starter needs the partner privilege to launch the other app.

---

## Features

| | |
|---|---|
| **Ads** | Blocks ads and Premium upsells in the network path and in Home, Home Refresh, Subscriptions, Search, Watch Next, and Shorts. This stays separate from SponsorBlock. |
| **SponsorBlock** | Skips sponsors, intros, outros, interactions, self-promo, and fillers, or jumps to the highlight. |
| **Picture** | Plays through Samsung's Cobalt decoder. You can prefer a codec (`AV1`, `VP9`, `AVC1`), keep resolution ahead of codec, allow HDR, and prefer 5.1 audio. |
| **Interface** | Stock YouTube TV look, the **Who's watching?** screen, QR sign-in, and an optional Monokai Pro theme. |
| **Remote** | Hold OK for faster playback, number keys to jump through a video, resume, a playback HUD, Return YouTube Dislike, and screensaver suppression. |
| **Cold boot** | A Tizen 6 TV whose clock is still in 1970 can still reach YouTube. Certificates stay valid, DNS falls back if a lookup hangs, and settings can be backed up on the TV. |

---

## Remote

| Button | Action |
|---|---|
| **Green** | TizenTubeX Settings |
| **Blue** | Playback speed |
| **Red** | Theme color editor |
| **0 – 9** | Jump to 0%–90% of the current video. Ignored while Search or another text field is focused. |
| **Back** | On the startup screen, closes TizenTubeX. During a video, Back is YouTube's own back button. |

---

## If something fails

- **Sign in** from YouTube's own QR or TV-code screen. Profiles stay on the **Who's watching?** screen unless you turn that off in Settings.
- **Tizen 8, 9, or 10 stops before YouTube opens.** Install `TizenTubeXStarter.wgt` and launch **TizenTubeX Starter** so the proxy on port `8211` is up, then open TizenTubeX again.
- **The starter will not install.** Enable **Force Samsung Certificate** and **Partner Signing** in Apps2Samsung, then try again.
- **Move your settings.** Open **TizenTubeX Settings → Backup & Restore**.

More detail is in the [installation guide](docs/README.md).

---

## Build

Requires [Node.js](https://nodejs.org/).

```bash
npm test
npm run build:wgt
```

The packages land in `release/TizenTubeXCobalt.wgt` and `release/TizenTubeXStarter.wgt`.

---

## Credits

Forked from [TizenTube](https://github.com/reisxd/TizenTube) by Reis Can, and maintained by [REFFIXX](https://github.com/REFFIXX). Listed in [Tizen Community Packages](https://github.com/Apps2Samsung/tizen-community-packages) for Apps2Samsung.

Licensed under the [GNU General Public License v3.0](./LICENSE).
