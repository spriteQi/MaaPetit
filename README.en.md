<div align="center">

<img src="resource/icon.png" alt="MaaPetit" width="220" height="220" />

# MaaPetit

[简体中文](README.md) · **English**

✨ An automation & companion assistant for *Petit Planet* (《星布谷地》) ✨

[![Release](https://img.shields.io/github/v/release/architect9331/MaaPetit?include_prereleases&label=release&color=2f7d57)](https://github.com/architect9331/MaaPetit/releases)
[![Stars](https://img.shields.io/github/stars/architect9331/MaaPetit?color=d6a24a)](https://github.com/architect9331/MaaPetit/stargazers)
[![Downloads](https://img.shields.io/github/downloads/architect9331/MaaPetit/total?color=4a9f76)](https://github.com/architect9331/MaaPetit/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-237483)](https://github.com/architect9331/MaaPetit/releases)
[![QQ Group](https://img.shields.io/badge/QQ%20Group-1131051992%20%7C%201139251633%20%7C%201129074063%20%7C%201140330401%20%7C%20633120135-4c8bf5)](#community--feedback)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only-54665e)](LICENSE)

Built on MaaFramework and local vision models for *Petit Planet*: daily reward claims, 3D beacon navigation, multi-scenario auto-fishing, safe auto-cooking, 12 resident exploration helpers, Windows HDR tone-mapped capture, and a six-in-one offline handbook & planning suite covering crops & compost, flower hybridizing, cooking recipes, neighbors, creatures, and Starsea islands.

Powered by [MaaFramework](https://github.com/MaaXYZ/MaaFramework) & [MXU](https://github.com/MistEO/MXU)

[Website](https://maapetit.com) · [Download Latest](https://github.com/architect9331/MaaPetit/releases) · [Documentation](docs/en-us/README.md) · [User Manual](docs/en-us/manual/README.md) · [Changelog](CHANGELOG.md) · [Build Guide](docs/en-us/develop/build.md)

</div>

> [!CAUTION]
>
> Please beware of unofficial redistributions, bundled paid packages, or accounts impersonating the project with "ban-proof" claims. Downloads from unofficial sources may contain **malware or tampered binaries** and are usually outdated. Always download from official channels such as [GitHub Releases](https://github.com/architect9331/MaaPetit/releases) or the [official website](https://maapetit.com).

## ⚠️ Disclaimer & Risk Notice

> [!NOTE]
>
> MaaPetit is a third-party open-source utility that simplifies repetitive gameplay in *Petit Planet* solely through visual, OCR, and audio recognition combined with simulated keyboard/mouse input. It does not read or modify game process memory, inject code into the game process, or alter any game files or data.
>
> This project complies with applicable laws and regulations, is free and open-source, and is intended strictly for personal learning and technical exchange. Do not use it for any commercial or for-profit purpose.

1. **Intended Use**: This project (MaaPetit) is a non-profit open-source tool created solely for personal study and exchange of image recognition and automated testing techniques. Do not use it for commercial gain or any unlawful purpose.
2. **Copyright & Non-Affiliation**: All copyrights to game visuals, text, icons, and related assets belong to the respective game developer and operator. This is an independent third-party open-source project and is not affiliated with the official *Petit Planet* team.
3. **Completely Free**: This project is completely free and open-source on GitHub ([MirrorChyan](https://mirrorchyan.com/zh/projects?rid=MaaPetit&source=maapetit_readme) is strictly an optional high-speed download and update mirror). If you paid for this software, a repackaged bundle, or a derivative build without being informed of this, please request a refund from the seller immediately.
4. **Use at Your Own Risk**: Use automation tools responsibly and abide by *Petit Planet*'s Terms of Service and applicable laws. You are solely responsible for evaluating and assuming all risks arising from using this project (including but not limited to account anomalies, feature restrictions, reward clawbacks, account bans, unintended item consumption, or device issues). The developers and contributors assume no liability.

> [!CAUTION]
>
> Technical boundaries such as "no memory reading and no file modification" do **not** constitute permission from the game operator to use this tool. The game operator may still impose feature restrictions, reward clawbacks, or account bans under its Terms of Service and anti-cheat rules, and automated input carries irreversible risks such as unintended item consumption when UI layouts or settings change.
>
> Official game policies: CN Server [Terms of Service](https://planet.mihoyo.com/terms/user) / [Privacy Policy](https://planet.mihoyo.com/terms/privacy) | Global Server [Terms of Service](https://planet.hoyoverse.com/en-us/terms/user) / [Privacy Policy](https://planet.hoyoverse.com/en-us/terms/privacy)
>
> Please understand and voluntarily accept all potential risks before use. For full terms, see the [MaaPetit Risk Disclaimer](docs/en-us/manual/risk-disclaimer.md) and [MaaPetit User Agreement](docs/en-us/manual/user-agreement.md).

## Download & Installation

Go to [GitHub Releases](https://github.com/architect9331/MaaPetit/releases) and choose the package for your platform:

| Platform | Download | Notes |
| --- | --- | --- |
| Windows | [![Setup x64](https://img.shields.io/badge/Setup-x64-1f6feb)](https://github.com/architect9331/MaaPetit/releases)<br>[![Portable x64](https://img.shields.io/badge/Portable-x64-56b4d3)](https://github.com/architect9331/MaaPetit/releases) | Installer recommended (supports silent background updates); portable `.zip` runs `MaaPetit.exe` after full extraction into a normal folder |
| macOS | [![Apple Silicon DMG](https://img.shields.io/badge/Apple_Silicon-DMG-555555?logo=apple&logoColor=white)](https://github.com/architect9331/MaaPetit/releases) | Apple Silicon only (macOS 14+), drag the DMG app into Applications ([macOS Guide](docs/en-us/manual/macos.md)) |
| Linux | [![Tar.gz x64](https://img.shields.io/badge/Tar.gz-x64-e95420?logo=linux&logoColor=white)](https://github.com/architect9331/MaaPetit/releases) | Portable archive; extract and run `./MaaPetit.sh` |

> `*.patch.zip` and `*-update.json` files in Release assets are strictly for in-app auto-updates—do **not** download or extract them manually.

For browser-only control, run `maapetitd.exe` in the extracted folder. See [Headless service](docs/en-us/manual/settings.md#headless-service) for pairing, TLS and schedules. To switch the desktop UI to English, open **Settings (top-right gear icon) -> Appearance -> Language -> English** (recognition templates currently target the Simplified Chinese in-game UI).

[Already have a MirrorChyan CDK? Fast download via MirrorChyan ->](https://mirrorchyan.com/zh/projects?rid=MaaPetit&source=maapetit_readme)

See [Quick Start & Install](docs/en-us/manual/quick-start.md) and [Connection, Display & HDR](docs/en-us/manual/connection.md) to pick your display profile (`16:9 Windowed` or `16:10 Fullscreen`), configure Windows HDR capture compatibility, and verify keybinds. Incremental updates are supported via MirrorChyan and GitHub (including custom mirrors).

## Features at a Glance

- 📅 **Daily Claims & Rewards**: One-click claiming for Mailbox, Event Center check-ins & rewards, Loomix Footprints, Omnidex, Galactic Bazaar daily social rewards, and gift codes. Supports automatic game launch/close and background execution for UI-only claim tasks.
- 🗺️ **3D Auto-Navigation**: Tracks map beacons to steer, sprint, vault over low obstacles, and climb pier stairs automatically, travelling to Elsasani for the Galactic Bazaar or running straight to any specified Neighbor.
- 🎣 **Multi-Scenario Auto-Fishing & Radiant Report**:
  - **Coastal Patrol Fishing**: Built-in offline ONNX vision detects ocean water, wooden piers, and ordinary/golden-rim fish across day, dusk, night, and Windows HDR; sprints along open shoreline, glides around piers, filters by *All / Golden-Rim Priority / Golden-Rim Only*, executes smooth 180-degree turns at dead ends, and uses `M`-map localization to return to the sea if pushed inland.
  - **Bazaar Bridge Fishing**: Patrols all four corners of the Galactic Bazaar arch bridge in an H-shaped route with canal-tuned fish detection, **Avoid Stealing Fish** (yields occupied corners immediately), and real-time bobber-drift retraction.
  - **Pond Auto-Fishing**: Follows a white line along a pond or inland lake and moves to the bank to cast at fish shadows. Supports loops and out-and-back routes.
- 🍲 **Safe Auto-Cooking**: Batch-cooks selected recipes at a stove without touching the quantity slider, backed by two-frame ingredient slot rarity verification and instant cancellation if a high-quality purple/gold confirmation prompt appears.
- 🧭 **Resident Assist (12 Items)**: Toggle anytime with a global hotkey (default `F9` or mouse side buttons). Includes 12 independent helpers: Auto-Dialogue (with Neighbor/function menu protection & custom blacklists), Auto-Pickup (3 exact sub-toggles for standard pickup, mature crops, and snowballs + allow/block lists), Auto-Reel Fishing, Auto-Eat Food, Auto-Jump, Auto-Sprint, Auto-Clamming, Auto-Bug Catching, Alai Stage Auto-Rhythm Challenge, Cooking Assist, Footprints Auto-Claim, and Auto-Claim Omnidex Rewards.
- 🌱 **Crop & Compost Workbench**: Covers all 17 crops and 68 Radiant King mutations (including 17 rare materials) with `3x3` color-tag layouts & 5-step pity tracker, a hidden N-P-K compost tier and overflow calculator across Planting Lv. 1-12, Today's Greenmarket `12:00` / `20:00` profit & visit-split planner, and a 153-fruit collection tracker.
- 🌸 **Flower Hybrid Workbench**: Covers all 14 flower families (93 colors) with multi-generation breeding trees, a dual-constraint layout solver (`4` to `300` plants, paintable terrain obstacles, strict anti-cross-contamination, and next-day bud distribution estimates), and local collection tracking.
- 🍳 **Cooking Recipe Workbench**: Indexes all 165 dishes (44 Simple, 43 Signature, 32 Banquet, 9 Free Cook, 25 Secret, 8 Miracle Feast, and 4 Mystery) with buff trigger rates, base Dough prices, a wide two-column Pantry Matcher with automatic parent-category inference, and local collection tracking.
- 📚 **Neighbors, Creatures & Starsea Handbooks**: Browse 10 neighbors, 317 creatures, and 45 Starsea islands offline with an interactive star map, cross-handbook links, and local collection progress tracking.
- 🖥️ **HDR Capture, Themes & Local MCP**: Windows WGC FP16 + GPU tone-mapped HDR compatibility (`50%` to `150%` live brightness compensation), Light/Dark themes with 8 built-in accent presets, server-timezone `06:00` reset and market timers, local Web UI (`12701`), scheduled runs, [WeChat, QQ Bot and Webhook notifications](docs/en-us/manual/notifications.md), and a zero-cloud local stdio MCP server (`python -m maapetit.mcp`) for Claude Code and Codex.

![MaaPetit main interface: daily tasks, quick workbenches, resident assist, and live logs](docs/images/overview-light-en.png)

<details>
<summary>🎣 Preview Auto-Fishing & Resident Assist</summary>

![Coastal Patrol Auto-Fishing: fish shadow strategy, auto-eat, and haul statistics](docs/images/fishing-coastal-en.png)

![Resident Assist: 11 exploration and life-sim assist switches with global hotkey toggle](docs/images/resident-assist-en.png)

</details>

<details>
<summary>🌱 Preview Crop & Compost Workbench</summary>

![Crop Workbench: 17 crops and 68 Radiant King 3x3 mutation lookup and pity counter](docs/images/crop-workbench-en.png)

![Compost N-P-K Calculator: hidden ratios and one-click recommended recipes](docs/images/crop-fertilizer-en.png)

</details>

<details>
<summary>🌸 Preview Flower Hybrid Workbench</summary>

![Flower Hybrid Workbench: dual-constraint space and count layout solver](docs/images/flower-workbench-en.png)

</details>

<details>
<summary>🍳 Preview Cooking Recipe Workbench (All 165 Dishes)</summary>

![Cooking Recipe Workbench: all 165 dishes with category counts, buff chance, and base Dough prices](docs/images/cooking-workbench-en.png)

</details>

<details>
<summary>🌙 Preview Dark Theme & Accent Palettes</summary>

![Dark theme main interface](docs/images/overview-dark-en.png)

![Appearance settings: languages, light/dark modes, and 8 built-in accent colors](docs/images/settings-appearance-en.png)

</details>

## Documentation

Browse the online docs at [maapetit.com/en/docs/](https://maapetit.com/en/docs/) or read the Markdown guides in [`docs/en-us/`](docs/en-us/README.md):

[Quick Start](docs/en-us/manual/quick-start.md) · [Connection & HDR](docs/en-us/manual/connection.md) · [Task Queue](docs/en-us/manual/features/README.md) · [Daily Claims & Navigation](docs/en-us/manual/features/daily.md) · [Auto-Fishing](docs/en-us/manual/features/fishing.md) · [Safe Auto-Cooking](docs/en-us/manual/features/cooking.md) · [Resident Assist](docs/en-us/manual/features/resident-assist.md) · [Planning Workbenches](docs/en-us/manual/features/workbenches.md) · [Settings & Updates](docs/en-us/manual/settings.md) · [AI Assistant & MCP](docs/en-us/manual/ai-assistant.md) · [FAQ](docs/en-us/manual/faq.md)

## Contributing

Pull requests, calibrated in-game samples, and bug reports are welcome. Before proposing new features, please check the [Permanent Non-Goals Statement](docs/en-us/develop/non-goals.md). See [Build & Packaging](docs/en-us/develop/build.md) for Windows build setup, [Architecture](docs/en-us/develop/architecture.md) for client/agent internals, [Protocol Overview](docs/en-us/protocol/README.md) for `interface.json` and MCP schemas, and [Contributing & PR Guide](docs/en-us/develop/contributing.md) for workflow guidelines.

## Community & Feedback

- 💬 **User QQ Groups**: **1131051992** (Group 1) / **1139251633** (Group 2) / **1129074063** (Group 3) / **1140330401** (Group 4) / **633120135** (Group 5)  
  For usage questions, feature requests, in-game screenshots, and casual chatting (join any group).
- 👨‍💻 **Developer QQ Group**: **1136899996**  
  Dedicated to development discussion and code contributions. (For general usage questions, please join the user groups above.)

You can also open a [GitHub Issue](https://github.com/architect9331/MaaPetit/issues) for bug reports or suggestions.

If MaaPetit saves you time, please consider giving it a [⭐ Star](https://github.com/architect9331/MaaPetit)!

## Acknowledgements

**Special thanks to [Bugu Tunes / Tingpu (xingbugudi-music-tool)](https://github.com/Yun-19999/xingbugudi-music-tool).** The Auto Music (tiles/instruments) workbench draws on the lead-melody tracking, key inference, and rhythm transcription ideas in Tingpu v2.1.0, and integrates the [Bugu Tunes public song catalog](https://bugu-tunes.yixiaojiu.top/): players can search public scores in-app by title, instrument, and difficulty and import them with one click. Thank you to the Bugu Tunes and Tingpu authors, and to every community member who has contributed a score!

- [MaaFramework](https://github.com/MaaXYZ/MaaFramework): Automation framework.
- [MXU](https://github.com/MistEO/MXU): Desktop client foundation.
- [MirrorChyan](https://mirrorchyan.com/zh/projects?rid=MaaPetit&source=maapetit_readme): High-speed download and update distribution.
- [XXB](https://github.com/mywen35-beep/XXB): Reference inspiration for fishing bite-icon and red-line tension detection.
- [MaaCommonAssets](https://github.com/MaaXYZ/MaaCommonAssets) / [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR): OCR models.

Thanks to everyone who contributed code, reported issues, and shared in-game samples!

<a href="https://github.com/architect9331/MaaPetit/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=architect9331/MaaPetit" alt="Contributors" />
</a>

## Star History

<a href="https://www.star-history.com/#architect9331/MaaPetit&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=architect9331/MaaPetit&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=architect9331/MaaPetit&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=architect9331/MaaPetit&type=Date" />
 </picture>
</a>

## License

This project's source code is licensed under **[AGPL-3.0-only](LICENSE)**. Third-party component licenses and attributions are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
