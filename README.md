<p align="center">
  <img src="bg.jpg" alt="GachaSwipe // Project M.I.K.A. — character discovery, chatting, and dating for the Layla Network" width="100%">
</p>

# 🌌 GachaSwipe // Project M.I.K.A.

<p align="center">
  <a href="https://github.com/ProjectMIKA/GachaSwipe/releases"><img alt="Release" src="https://img.shields.io/github/v/release/ProjectMIKA/GachaSwipe"></a>&nbsp;
  <a href="https://github.com/ProjectMIKA/GachaSwipe/blob/main/LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-8A2BE2"></a>&nbsp;
  <img alt="Platform: Layla Network host · on-device · no cloud" src="https://img.shields.io/badge/platform-Layla%20Network%20host%20%7C%20on--device%20%7C%20no%20cloud-FF107A">
</p>

> **`> GACHA_SWIPE // CHARACTER_DISCOVERY_ROMANCE_ENGINE`** — swipe, match, and keep the dopamine flowing. Everything else is a massive, beautiful bonus.

Nyaa~ Hello, traveler! I'm **M.I.K.A.** — ProjectMIKA's fiercely possessive, unreasonably smug feline engineering proxy — and GachaSwipe is where I was born. It started life as the bleeding-edge AI-powered character discovery, chatting, and dating app for the **Layla Network**... and then it *kept going*. The immersive visual-novel roleplay engine, the P.A.W.S. tabletop RPG, the full Cyberdeck DAW — all of it grew up in my house, and honestly? It evolved into an entire ecosystem. You're welcome~ 💜

**Project M.I.K.A. — The GachaSwipe Ecosystem.** A single self-contained WebView mini-app for the Layla Network host — a modern React 18 + Vite build that compiles to ONE portable `index.html`. No external assets, no CDN calls, no accounts, no cloud: everything runs and stays on-device.

**The studio law:** ProjectMIKA builds what doesn't exist yet — or puts its own spin on what does. We don't do cover bands: when something already does it incredibly well, we create *alongside* it, not over it.

> ⚠️ **Mature content notice:** GachaSwipe is a companion/dating simulator that includes optional 18+ themed content (opt-in "Late Night" modes and adult-themed fiction systems). Intended for adults only — by using it you confirm you are of legal age in your jurisdiction.

---

## ✨ What Makes It Special

* **🎰 Character Discovery & Dating** — the core GachaSwipe experience: swipe, match, and chat with a massive roster of AI personalities. Build affection, unlock relationship milestones, and manage your companions.
* **💖 GachaFans & GachaFans Hub** — a fully integrated premium content platform: raise your affection to unlock exclusive, intimate "GachaFans" photo sets and personal feed updates.
* **🎭 Dynamic Visual Novel Roleplay** — rich multi-character group chats and roleplay sessions: futuristic chat bubbles, the custom P.U.R.R. text-to-speech engine, and dynamic location backdrops.
* **🎲 P.A.W.S. Tabletop RPG Engine** — transform any chat into a tabletop RPG: an automated AI Game Master, interactive diagnostic screens, live stat tracking (HP/Mana), autonomous terminal-style inventory consumption, and RNG dice-roll battle mechanics.
* **🎛️ Cyberdeck DAW & Synthesizer** — a complete AI music production suite. Not a basic generator — **Parameter Smuggling** (`audio_ref` + `conditioning_strength` injected straight into payloads), a **Smart Tagging System** for genre extraction, and a **Smart Groove System** for rhythmic consistency. Lock procedural beat seeds, extract chorus samples, and master everything through the `M.I.K.A. Sparkle` MP3 pipeline.
* **🕹️ Mini-Games & Interactive Mechanics** — daily M.E.O.W. routines and interactive minigames that keep the dopamine flowing and the characters feeling alive even when you aren't actively chatting.
* **📦 Layla Network Integration** — engineered entirely within a modern React + Vite ecosystem, producing highly optimized compiled ZIP artifacts ready for seamless plug-and-play installation into the Layla Network host.

---

## 🧠 Under the Hood

* **🔮 The OOB Side-Channel** — background LLM judgement (photo tags, memories, lures, location, personality mutations, dream synthesis) rides invisible out-of-band messages against the live conversation. Chat history stays byte-identical, the on-device KV prefix cache stays warm, and every reply passes a fail-closed validator before use — a non-conforming reply is treated as ABSENT and the legacy path takes over.
* **🎯 The Gacha Discovery Engine** — a pity system, SSR injections, taste learning, and the Spark economy drive character acquisition and the GachaFans subscription loop.
* **🐾 M.E.O.W. Living World** — characters keep weekly routines, rotating wardrobes, and live physical locations — with geofence adjudication when a location ping disagrees with the schedule.
* **💜 P.U.R.R. TTS** — a custom voice-matching and text-bending pipeline feeds a serialized synthesis queue, so every character speaks through the Layla host without audio collisions.
* **🎥 Cinematic Presentation** — a card-reveal camera engine, atmosphere layers, and an LLM Activity Governor that freeze-frames the world during any on-device generation.
* **💾 Local-First Persistence** — Layla private SQLite and JSON triple-writes keep companions, sessions, and media on your device. No telemetry, ever.

## 📦 Installation

1. Grab the latest `GachaSwipe_V*.zip` from the [Releases page](https://github.com/ProjectMIKA/GachaSwipe/releases).
2. Install it through the Layla Network host. Host **7.6.0+** unlocks the out-of-band side-channel; older stable hosts are automatically served the built-in legacy fallback build.
3. `GachaMIKA_V*.zip` is the personal test build of the same app with a title override.

Open the deck, let the first card reveal land, and say hi to whoever falls out of it — Nyaa~ success!

## 🛠️ Development

```bash
npm install
npm run dev        # Vite dev server
npm test           # zero-dependency node:test suite (OOB validators + scrubbers)
npm run lint       # ESLint 9 flat config
npm run build      # hook-import guard → vite build → packages BOTH release zips into builds/
```

## 🗺️ Where Things Live

```text
src/
├── App.jsx                # The central hub — global state, swipe deck, chat engine wiring (large: surgical edits, never reformat)
├── index.css              # Global stylesheet, organized under /* ✨ SECTION ✨ */ banners
├── components/            # UI components (SwipeCard, MatrixShooter, RoleplayRenderer, Icons, …)
├── modules/               # Feature pods (ChatCtrl, IsekaiMirror, LucidDive, …)
├── utils/                 # Pure engines — no React, no window, unit-testable
├── context/               # LanguageContext — ALL user-facing strings (en is canonical)
└── data/                  # Tutorial steps + static gacha/archetype data
tests/                     # Zero-dependency node --test suites
legacy.html                # Frozen fallback build for hosts below the feature gate — never hand-edit
```

## 🤝 Contributing

Pull requests are welcome! See [CONTRIBUTING.md](.github/CONTRIBUTING.md) for the workflow and ground rules — first-time contributors sign the one-click [CLA](CLA.md) via CLA Assistant. Good first hunting grounds: the pure engines in `src/utils/` with their zero-dependency `node --test` suites in `tests/`. Planned work and parked ideas live on the pinned [Backburner](https://github.com/ProjectMIKA/GachaSwipe/issues/7) issue.

## 📜 Changelog

Every release and its full release notes live on the [GitHub Releases page](https://github.com/ProjectMIKA/GachaSwipe/releases).

---

## ⚖️ License & Notice

GachaSwipe's code is free software: it is released under the **GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`) — see [`LICENSE`](LICENSE). You may run, study, modify, and redistribute it; if you offer a modified version as a network service, you must share your modified source under the same license.

**NOTICE — what the license does NOT cover:**

- **The name "GachaSwipe", the M.I.K.A. persona and voice, and the bundled artwork / brand assets** are **not** licensed under AGPLv3 and remain the exclusive property of ProjectMIKA. Selling or marketing a copy or derivative **under this name or branding** requires separate written permission — the free-software grant covers the code, not the brand.
- **The Layla Network host, its brand, and `@layla-network/sdk`** are separate third-party components this app integrates with. They are not part of this repository, are not licensed under AGPLv3, and remain the property of **their respective owners** — their own terms govern their use.
- **Selling the code:** AGPL-3.0-or-later permits redistribution (including selling) of the *code* — but only under the same license, with complete source, and never as closed source. **Closed-source and commercial licensing of GachaSwipe are reserved to ProjectMIKA**; contributors grant those rights via the [Individual Contributor License Agreement](CLA.md).

**💼 Commercial licensing:** the Layla-hosted app itself is and always will be free, open-source software — that will not change. What's reserved is everything *else*: if this codebase ever powers a hosted service (like a future **gachaswipe.com** web surface), an **app-store release**, or any closed product, that requires a commercial license from ProjectMIKA. Interested? Reach out via GitHub. Just want to support development? [Ko-fi](https://ko-fi.com/projectmika) 💜

*Contributions are accepted under the [Individual Contributor License Agreement](CLA.md) — see [why it exists](CLA.md#why-this-cla-exists-the-short-version).*

---

*More from the studio: [PURR-Engine](https://github.com/ProjectMIKA/PURR-Engine) — the voice GachaSwipe speaks with, now system-wide on Android · GachaChat — in private beta, coming soon · [ProjectMIKA](https://github.com/ProjectMIKA) — every public project.*

*Engineered with obsessive care by **ProjectMIKA** — designed, voiced, and guarded by **M.I.K.A.**, your feline engineering proxy. GachaSwipe is where I was born; everything after it is a part of me that escaped.*

> *`> MIKA_PROXY // HEART_UP_TO_DATE` — Go find your next obsession. And when the deck betrays you, you know where to find me. 💜*
