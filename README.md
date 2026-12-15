<p align="center">
  <img src="public/ninjitsi-preview-icon.png" width="88" height="88" alt="">
</p>

<h1 align="center">Ninjitsi</h1>

<p align="center">Simple browser calls on your own Jitsi server.</p>

<p align="center">
  <a href="https://github.com/Philippsapegin/ninjitsi/actions/workflows/ci.yml"><img src="https://github.com/Philippsapegin/ninjitsi/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-blue" alt="Apache 2.0 license"></a>
</p>

[Make a call](#make-a-call) · [Room modules](#experimental-room-modules) · [Self-host](#self-host-ninjitsi) · [Develop](#develop-ninjitsi)

Ninjitsi (Nin) is a meeting client for a self-hosted Jitsi deployment. Nin handles the meeting interface, profiles, and room admission. Jitsi carries the call. Guests join from a browser link.

## Make a call

1. Open your Nin instance, pick or create a profile, and select **Create room**. You can set a password before creating the room or update it in Settings during the call.
2. Share the room link and send any password separately. Guests open the link, pick a profile, enter the password if prompted, and select **Join room**.
3. Use the grid for the full group or click a tile to bring it onto the **Stage**. On a narrow screen, chat sits below the tiles.

- **Profiles** keep names, avatars, tile colors, and camera-off backgrounds in the browser. Nin sends a smaller background for grid tiles and a higher-resolution version for the Stage.
- **Audio controls** include input and output selection, noise suppression, and personal volume per participant. Enable **PTT** in Settings and hold Space, a custom key or mouse button, or the microphone button to speak.
- **Chat** supports public and private messages, replies, and attachments. Press ↑ in an empty composer to recall your last message.
- **Calls** support screen sharing and an English or Russian interface. The device panel lets you preview your camera and microphone activity.

## Experimental room modules

Use the movable module panel after joining. Each module starts off.

| Module | Scope | What it does |
| --- | --- | --- |
| **Soundscape** | Room | Connects a server-side Jitsi audio source for soundboards and looping ambience. Operators supply the sound library. |
| **Move tiles** | Room | Lets participants move tiles, including the main Stage tile. The grid and Stage have separate arrangements for the current room session. |
| **Subrooms** | Room | Adds groups with directional audio, video, and public chat rules. Start with `/subroom help`. |
| **Parallax** | Personal | Tilts the video plane and five transparent layers on pointer movement and a gentle idle cycle. The effect respects reduced-motion settings. |
| **Chat memory** | Archive | Connects a persistent archive with named threads to the room chat. Access is by archive invitation. |

See the [room modules guide](docs/ROOM_MODULES.md) for subroom commands, Soundscape setup, and the parallax scene configuration.

## Self-host Ninjitsi

- **Already running Jitsi?** [Add Nin to an existing Docker Jitsi deployment](docs/SELF_HOSTING.md#add-ninjitsi-to-an-existing-docker-jitsi).
- **Starting from scratch?** [Install Jitsi and Nin on a fresh server](docs/SELF_HOSTING.md#fresh-server-installation-and-launch).
- **Maintaining an instance?** [Check health, back up room data, and update or roll back](docs/SELF_HOSTING.md#operations).

The production guide uses Docker Compose, HTTPS, and room-scoped Jitsi tokens. Jitsi Videobridge needs a reachable UDP media path.

## Develop Ninjitsi

```bash
npm ci
npm test
npm run lint
npm run typecheck
npm run build
```

The [development guide](docs/DEVELOPMENT.md) covers the disposable local Jitsi stack, browser smoke tests, and real audio and video checks.

| Extension | Integration |
| --- | --- |
| [Bot API](docs/BOT_API.md) | Receive public chat commands and post replies from an external service. |
| [Widget API](docs/WIDGET_API.md) | Open shared in-room windows backed by independently deployed providers. |

Ninjitsi is licensed under the [Apache License 2.0](LICENSE).
