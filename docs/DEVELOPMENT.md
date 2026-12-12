# Development and testing

[Project overview](../README.md) · [Self-hosting](SELF_HOSTING.md) · [Room modules](ROOM_MODULES.md)

- [Technical checks](#technical-checks)
- [Local stack](#local-stack)
- [Browser smoke tests](#browser-smoke-tests)
- [Real Jitsi media tests](#real-jitsi-media-tests)

## Technical checks

Repository checks require Node.js 22.20 through 26.x and npm 10 or newer.

```bash
npm ci
npm audit --audit-level=moderate
npm test
npm run lint
npm run typecheck
npm run build:cloudflare
```

`npm test` covers room-code entropy, rate limiting, `scrypt` concurrency, JWT signatures and claims, expiration migration, non-evicting capacity, security headers, and admission-token issuance. It also checks portable microphone constraints (including iPhone Safari/Chrome), expired device identifiers, permission denial, camera selection after screen sharing, adaptive receiver constraints, and video-recovery timing. Simulated six-hour clock tests are not a six-hour real call.

Validate the production Compose model without printing its expanded secret:

```bash
JITSI_JWT_SECRET=$(openssl rand -hex 32) docker compose config --quiet
```

## Local stack

For a disposable local Jitsi + Ninjitsi stack:

```powershell
# Windows PowerShell
npm run stack:up
npm run stack:status
```

```bash
# Linux
./scripts/stack.sh up
./scripts/stack.sh status
```

The scripts download the pinned Jitsi release into `.local/`, generate a shared JWT secret, configure token-only admission, create the rootless directory layout, and start Ninjitsi at `http://localhost:3000` with Jitsi at `http://localhost:8000`.

## Browser smoke tests

Against a running Ninjitsi instance:

```bash
npm run smoke:rooms
npm run smoke:profiles
npm run smoke:visual
```

Standalone interaction and audio checks:

```bash
npm run smoke:interactions
npm run smoke:audio
```

`smoke:audio` measures the component with a locally generated signal and checks browser microphone capture. It does not prove remote WebRTC playback. Set `NINJITSI_FAKE_AUDIO_FILE` to a local WAV recording containing speech to additionally assert that suppression does not turn voice into silence. No test recording is bundled with the repository.

To check decoded remote audio, install the test Firefox build and run:

```bash
npx --no-install playwright-core install firefox
npm run smoke:audio:remote
```

`smoke:audio:remote` does not require a running Ninjitsi or Jitsi server. It bundles the current audio renderer and sends real RTP between Chrome and Firefox in all four sender/receiver combinations. It measures the resulting audio samples at 0%, 100%, and 200%, tests mute/unmute, microphone and media-file sources, track reattachment, autoplay recovery, and direct-playback fallback. Unlike a local oscillator-only test, it catches Chromium's silent remote Web Audio path when the original received track is not consumed by a media element. Firefox's fake microphone does not enable noise processing; the test verifies recovery with processing off. Use a speech WAV fixture to check Chrome speech with processing on.

## Real Jitsi media tests

Check the complete client, admission API, and Jitsi transport with:

```bash
NINJITSI_BASE_URL=http://localhost:3000 \
NINJITSI_FAKE_AUDIO_FILE=/absolute/path/to/test-speech.wav \
npm run smoke:audio:jitsi
```

`smoke:audio:jitsi` joins two Chrome clients and one Firefox client through the real UI. It measures every received voice stream, checks the two-person connection and three-person JVB connection, microphone/output selection, noise suppression on/off, microphone recovery after a simulated OS capture-ended event, and reception after the third participant leaves. Test browsers suppress physical speaker output without muting the measured streams. The WAV fixture is recommended for meaningful noise-suppression testing. These tests measure decoded samples and playback state; listening with real microphones/headphones remains necessary to verify physical devices and acoustics.

Set `NINJITSI_AUDIO_STABILITY_MS=21600000` to keep all three test clients connected and repeatedly measure every incoming audio stream for six hours. This complements the transport stability suite below.

On failure, the audio suite prints ICE/conference event history, selected transport, participant tracks, and receiver playback state without dumping SDP or ICE credentials. RTP loss counters are observations, not proof of a network root cause; short successful runs do not rule out intermittent reconnects or long-call failures.

Check actual decoded video, screen-stop recovery, and automatic recovery of a deliberately suspended video subscription:

```bash
NINJITSI_BASE_URL=http://localhost:3000 npm run smoke:video:jitsi
```

`smoke:video:jitsi` joins three Chrome clients through the real UI and Jitsi transport. It asserts that new frames are decoded, not just that a `<video>` element exists. It checks repeated camera → screen → camera transitions with both the app's stop button and a simulated browser capture-ended event, deliberately suspends a received camera, pauses playback, and lowers the subscription to 180p. It checks automatic playback/subscription recovery, quality recovery after a sustained drop, and screen sharing after the third participant leaves. Screen content is synthetic, but publication, signalling, RTP and decoding use the real Jitsi stack. Static screen shares and background tabs do not trigger the camera-freeze watchdog. Allow a few minutes for this suite's recovery timeouts.

Set `NINJITSI_VIDEO_STABILITY_MS=7200000` for two additional hours of continuously sampled video, or `21600000` for six. A physical iPhone/Safari check is still necessary: desktop user-agent tests cannot prove iOS permissions, audio routing or background capture behavior.

Run the real media suite against a reachable Jitsi instance:

```bash
NINJITSI_BASE_URL=http://localhost:3000 \
NINJITSI_JITSI_URL=http://localhost:8000 \
NINJITSI_FORCE_JVB=1 \
npm run smoke:jitsi
```

For the required six-hour transport check:

```bash
NINJITSI_STABILITY_MS=21600000 \
NINJITSI_BASE_URL=https://call.example.com \
NINJITSI_JITSI_URL=https://jitsi.example.com \
NINJITSI_FORCE_JVB=1 \
npm run smoke:jitsi
```

`NINJITSI_FORCE_JVB=1` disables P2P in the test clients so the run actually
exercises the server media path. The media suite verifies token-only admission,
publication and reception of camera/microphone tracks, absence of local audio
playback, screen sharing, private chat isolation, replies, attachments, stable
grid behavior, per-participant volume, connection statistics, stage mode,
device switching (including audio output), local feed diagnostics, noise suppression, and transport recovery. A production
acceptance run still needs real devices on at least two physical networks; a
browser on the Docker host cannot prove NAT, firewall, TURN, acoustic, or
six-hour Internet behavior.

The visual suite also checks 320–1024 px viewports, the bottom chat,
two-column mobile grid, mobile scene layout, and settings/entry forms. It
checks layout in a browser viewport, not media behavior on a physical phone.
