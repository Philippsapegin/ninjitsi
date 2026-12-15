# Experimental room modules

[Project overview](../README.md) · [Self-hosting](SELF_HOSTING.md)

The movable panel appears after you join. Any admitted participant can switch the room-wide modules on or off. Parallax is a personal view option. All four start off.

## Move tiles

Drag a tile by its move handle. Positions are shared by slot for the current room session. The grid and Stage keep separate arrangements, and the large Stage tile can move too. Nin sizes the tiles automatically.

## Subrooms

Use commands in public chat. New participants start in `main`, and members of a group can hear, see, and read one another by default. To set a rule between groups, specify the source group first and the receiving group second.

| Command | Effect |
| --- | --- |
| `/subroom help` | Show the available commands. |
| `/subroom join balcony` | Join `balcony`, creating it if needed. |
| `/subroom leave` | Return to `main`. |
| `/subroom list` | List groups and their current members. |
| `/subroom rule main balcony audio allow` | Let `balcony` hear `main`. Use `video`, `chat`, or `all` to change the other channels, and `deny` to close a path. |
| `/subroom overlay balcony avatar` | Show avatars when video from `balcony` is hidden. Use `profile` for profile backgrounds or a room-local background asset ID for a shared image. |

Subroom media rules control playback and display in Nin. The underlying Jitsi conference still delivers the tracks. Explicit private messages use their own recipients.

## Soundscape

Soundscape joins Jitsi and publishes an audio track for each active source. The panel shows its connection status. The default source is silent until the API starts playback.

Room admission returns `modules.token`. Use it as `Authorization: Bearer <token>` with `GET` and `POST` to `/api/v1/rooms/<code>/modules`.

| POST body | Effect |
| --- | --- |
| `{"action":"toggle","module":"soundscape","enabled":true}` | Connect the main source. |
| `{"action":"source","id":"rain","group":"balcony","enabled":true}` | Connect a separate source that follows `balcony`'s outgoing audio rules. Use `null` as the group for a room-wide source. |
| `{"action":"play","id":"rain","file":"rain.ogg","loop":true}` | Play a file from the library. Set `loop` to `false` for a one-shot cue. |
| `{"action":"stop","id":"rain"}` | Stop playback from that source. |

The Compose worker mounts the `soundscape-library` volume read-only at `/sounds`. Operators supply the audio files. The worker uses `JITSI_URL` by default, and `NINJITSI_SOUNDSCAPE_JITSI_URL` can override it with an endpoint reachable from the worker. Include `soundscape` when building and starting the Compose project.

## Parallax

The video grid or Stage sits on one CSS plane, with three transparent layers behind it and two in front. The viewer's mouse adds tilt to the idle motion. Touch devices use the idle cycle, and the browser's reduced-motion preference makes the scene static. While a tile is being dragged, the view angle holds steady.

The bundled [scene configuration](../lib/roomParallax.ts) accepts an image and position for each decorative layer. `x` and `y` are fractions of the scene's width and height. `z` and `perspective` are fractions of its longest edge, with the video plane at `z = 0`. Pointer and idle amplitudes are in degrees. The idle cycle also exposes its period in seconds and the phase offset for yaw. The configuration and animation run in the viewer's browser.

## Chat memory

Set `NINJITSI_CHAT_MEMORY=1` on a token-protected Nin server to enable chat memory. The room creator can open **Memory** in the existing chat panel and create or connect an archive. An archive can be connected again from a new room. Disconnecting it ends access through that room and preserves the archive.

The archive owner can generate an invitation link. An invitation expires after two days and grants access to one browser. The browser stores its archive credential locally. Opening the room with a different browser or after clearing site data requires a new invitation. A room link grants access to the meeting, while archive invitations grant access to the archive.

The **Meeting** chat is the temporary call chat. The **Memory** view shows named threads and their unread counts. The archive owner can pin threads to the top. Messages and replies sent in a thread are stored in that archive. The experimental release stores text and replies. The image clipboard and file attachments are available in the temporary chat.

Chat history is stored in `chat-memory.sqlite` in the Nin data volume. Stop the web service before taking a filesystem copy of the volume so the database and its write-ahead log are captured together.
