# slop

Quick, vibe-coded projects, one per folder. Each folder stands alone: it has its own docs,
toolchain and lockfile, and its commands run from inside it.

| Folder | What it is |
| --- | --- |
| [`aeyes`](aeyes) | Media diet tracker: where you've spent your eyes |
| [`babesia`](babesia) | Disk treemap and ZFS manager drawn in blue dots, here or over SSH, in Blood |
| [`bank-simulation`](bank-simulation) | Simulator for strategies in the dice game BANK |
| [`bunny-stealth-game`](bunny-stealth-game) | Browser stealth game about a bunny, in Blood |
| [`bunny-wizard-game`](bunny-wizard-game) | Cozy browser game about a bunny wizard who crafts wands in a foggy valley, in Three.js |
| [`clipsmash`](clipsmash) | Search your media library by what is said in it |
| [`coppermind`](coppermind) | A drive for files kept on your own machine, for you and your agents, in Blood |
| [`FARM-gaming`](FARM-gaming) | Browser game set on a simulated 2006 internet |
| [`gbsp`](gbsp) | Second-screen game companions, served by a local hub |
| [`isometric-rally`](isometric-rally) | Comic-print rally game for phones, in Three.js |
| [`koreader-kweb`](koreader-kweb) | KOReader plugin that serves a web UI from a Kindle |
| [`minecraft-for-robots`](minecraft-for-robots) | Minecraft server and harness for a fleet of LLM-driven bots |
| [`minigame-bot-farming-game`](minigame-bot-farming-game) | Browser game about running an ad-fraud bot farm |
| [`podmaker`](podmaker) | Turns YouTube videos into private podcast feeds |
| [`rss.carter.works`](rss.carter.works) | Cloudflare Worker with feeds for sites that lack them |
| [`slop-reverse-engineering`](slop-reverse-engineering) | Reverse-engineering notes and tools for devices I own |

## Git hooks

`git config core.hooksPath .githooks` turns on each project's own hooks (`<project>/.githooks/`).
A commit or push runs only the hooks of the projects it changes.
