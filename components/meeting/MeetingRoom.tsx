"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  LoaderCircle,
  Maximize2,
  Radio,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { Brand } from "@/components/brand/Brand";
import { useCallTimer } from "@/hooks/useCallTimer";
import { useAudioTelemetry } from "@/hooks/useAudioTelemetry";
import { usePushToTalk } from "@/hooks/usePushToTalk";
import { useBotChat } from "@/hooks/useBotChat";
import { useRoomWidgets } from "@/hooks/useRoomWidgets";
import { useRoomModules, useSubroomOverlays } from "@/hooks/useRoomModules";
import { getStoredLocale, localize, useI18n } from "@/lib/i18n";
import { useJitsiConference } from "@/lib/jitsi/useJitsiConference";
import type { JoinOptions } from "@/lib/jitsi/useJitsiConference";
import type { ChatMessage, ChatReplyReference } from "@/lib/jitsi/types";
import {
  readCreatedRoomOwnerToken,
  readCreatedRoomPassword,
  readPendingJoin,
  rememberCreatedRoom,
} from "@/lib/room";
import { authorizeRoom, changeRoomPassword, getRoom, RoomApiError } from "@/lib/roomApi";
import { useRoomApiEnabled } from "@/lib/runtimeConfig";
import { playNinjitsiSound, prepareNinjitsiSounds } from "@/lib/sounds";
import { DEFAULT_PROFILE_TILE_COLOR } from "@/lib/profiles";
import { permits, subroomOf, type LayoutMode, type ModuleName, type Position, type RoomModulesAdmission } from "@/lib/roomModules";
import { SAMPLE_PARALLAX } from "@/lib/roomParallax";
import { AudioSinks } from "./AudioSinks";
import { RoomWidgets } from "./RoomWidgets";
import { RoomModulesPanel } from "./RoomModulesPanel";
import { CallControls } from "./CallControls";
import { ChatSidebar } from "./ChatSidebar";
import { ConnectionSummary } from "./ConnectionSummary";
import { JoinOverlay } from "./JoinOverlay";
import { MeetingToasts } from "./MeetingToasts";
import { SettingsPanel } from "./SettingsPanel";
import { VideoGrid } from "./VideoGrid";
import styles from "./MeetingRoom.module.css";

const EMPTY_JOIN_DETAILS: JoinOptions = {
  avatarDataUrl: "",
  displayName: "",
  isCreator: false,
  password: "",
  profileId: "",
  startAudioMuted: false,
  startVideoMuted: false,
  tileColor: DEFAULT_PROFILE_TILE_COLOR,
  videoBackgroundDataUrl: "",
  videoBackgroundRevision: "",
};

interface MeetingRoomProps {
  roomName: string;
}

type RoomGate =
  | { status: "checking"; error: null }
  | { status: "ready"; error: null }
  | { status: "failed"; error: string };

export function MeetingRoom({ roomName }: MeetingRoomProps) {
  const router = useRouter();
  const { locale, tr } = useI18n();
  const conference = useJitsiConference(roomName);
  const ptt = usePushToTalk(conference.setAudioMuted, conference.status === "joined", conference.isAudioMuted);
  const [eventsToken, setEventsToken] = useState<string | null>(null);
  const [widgetToken,setWidgetToken]=useState<string|null>(null);
  const [moduleAdmission, setModuleAdmission] = useState<RoomModulesAdmission | null>(null);
  const [audioTelemetryEnabled, setAudioTelemetryEnabled] = useState(false);
  const [chatMemoryEnabled, setChatMemoryEnabled] = useState(false);
  const [moduleBackgroundToken, setModuleBackgroundToken] = useState<string | null>(null);
  const [moduleNotices, setModuleNotices] = useState<ChatMessage[]>([]);
  const [moduleError, setModuleError] = useState("");
  const [parallaxEnabled, setParallaxEnabled] = useState(false);
  const { state: modules, request: moduleRequest } = useRoomModules(roomName, moduleAdmission, conference.status === "joined");
  const overlays = useSubroomOverlays(roomName, moduleBackgroundToken, modules);
  const roomWidgets=useRoomWidgets(roomName,widgetToken,conference.status==='joined',conference.chatMessages);
  const botChat = useBotChat(roomName, eventsToken, conference.status === "joined", conference.chatMessages);
  const localGroup = modules ? subroomOf(modules, modules.member) : "main";
  const groupOf = (member?: string) => modules ? subroomOf(modules, member) : "main";
  const participants = useMemo(() => conference.participants.filter(participant => !participant.soundscapeSource), [conference.participants]);
  const participantGroups = useMemo(() => new Map(participants.map(participant => [participant.id,
    modules ? subroomOf(modules, participant.roomModuleMember) : "main"])), [modules, participants]);
  const chatMessages = useMemo(() => [...conference.chatMessages, ...botChat.botMessages, ...roomWidgets.messages, ...moduleNotices]
    .filter(message => {
      if (!modules?.enabled.subrooms || message.isLocal || message.isPrivate || message.isBot) return true;
      const group = participantGroups.get(message.senderId);
      return group ? permits(modules, group, localGroup, "chat") : message.isScoped;
    })
    .sort((a, b) => a.timestamp - b.timestamp),
  [conference.chatMessages, botChat.botMessages, roomWidgets.messages, moduleNotices, modules, participantGroups, localGroup]);
  const roomApiEnabled = useRoomApiEnabled();
  const [joinDetails, setJoinDetails] =
    useState<JoinOptions>(EMPTY_JOIN_DETAILS);
  const [joinDetailsReady, setJoinDetailsReady] = useState(false);
  const [protectedRoom, setProtectedRoom] = useState(false);
  const [roomOwnerToken, setRoomOwnerToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [admissionError, setAdmissionError] = useState("");
  const [isAdmissionBusy, setIsAdmissionBusy] = useState(false);
  const [isRejoinBusy, setIsRejoinBusy] = useState(false);
  const [rejoinError, setRejoinError] = useState("");
  const rejoinRequest = useRef<AbortController | null>(null);
  const [roomCheckAttempt, setRoomCheckAttempt] = useState(0);
  const [focusedParticipantId, setFocusedParticipantId] = useState<
    string | null
  >(null);
  const [participantVolumes, setParticipantVolumes] = useState<
    Record<string, number>
  >({});
  const audioVolumes = { ...participantVolumes };
  for (const participant of conference.participants) {
    const source = participant.soundscapeSource && modules?.sources[participant.soundscapeSource];
    if (participant.soundscapeSource
      ? !modules?.enabled.soundscape || !source || (source.group !== null && !permits(modules, source.group, localGroup, "audio"))
      : !permits(modules, groupOf(participant.roomModuleMember), localGroup, "audio")) {
      audioVolumes[participant.id] = 0;
    }
  }
  const visibleParticipants = participants.map(participant => {
    const group = participantGroups.get(participant.id)!;
    if (participant.isLocal || permits(modules, group, localGroup, "video")) return participant;
    const fallback = modules?.groups[group];
    const overlay = fallback ? overlays?.[fallback] : undefined;
    return { ...participant, videoMuted: true, isScreenSharing: false,
      videoBackgroundEnabled: Boolean(overlay) || (fallback !== "avatar" && participant.videoBackgroundEnabled),
      videoBackgroundUrl: overlay ?? participant.videoBackgroundUrl,
      videoBackgroundStageUrl: overlay ?? participant.videoBackgroundStageUrl };
  });
  if (modules?.enabled.layout) visibleParticipants.sort((a, b) => a.id.localeCompare(b.id));
  const [roomGate, setRoomGate] = useState<RoomGate>({
    status: "checking",
    error: null,
  });
  const participantSoundReadyRef = useRef(false);
  const previousRemoteParticipantIdsRef = useRef<Set<string>>(new Set());
  const creatorEntrySoundPlayedRef = useRef(false);
  const callIsActive =
    conference.status === "joined" ||
    conference.status === "reconnecting";
  const timer = useCallTimer(callIsActive);
  const telemetryToken = audioTelemetryEnabled ? moduleAdmission?.token ?? null : null;
  const markAudioIncident = useAudioTelemetry(roomName, telemetryToken, callIsActive, {
    status: conference.status, participants: conference.participants,
    microphoneMuted: conference.isAudioMuted, readTransport: conference.readAudioTransport,
  });
  useEffect(() => {
    const unlock = () => prepareNinjitsiSounds(conference.audioOutputId);
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [conference.audioOutputId]);
  const showJoinOverlay =
    conference.status === "idle" ||
    conference.status === "loading" ||
    conference.status === "connecting" ||
    conference.status === "failed";

  const activeFocusedParticipantId =
    focusedParticipantId &&
    visibleParticipants.some(
      (participant) => participant.id === focusedParticipantId,
    )
      ? focusedParticipantId
      : null;

  const { setBackgroundFocus } = conference;
  useEffect(() => {
    setBackgroundFocus(activeFocusedParticipantId);
  }, [activeFocusedParticipantId, setBackgroundFocus]);

  useEffect(() => {
    if (!callIsActive || !("wakeLock" in navigator)) {
      return;
    }

    let cancelled = false;
    let wakeLock: WakeLockSentinel | null = null;

    const requestWakeLock = async () => {
      if (
        cancelled ||
        document.visibilityState !== "visible" ||
        wakeLock
      ) {
        return;
      }

      try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener(
          "release",
          () => {
            wakeLock = null;
          },
          { once: true },
        );
      } catch {
        // The meeting remains usable if the browser or OS rejects wake lock.
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
      }
    };

    void requestWakeLock();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void wakeLock?.release();
      wakeLock = null;
    };
  }, [callIsActive]);

  useEffect(() => {
    if (conference.status !== "joined") {
      if (conference.status === "idle" || conference.status === "left") {
        participantSoundReadyRef.current = false;
        previousRemoteParticipantIdsRef.current = new Set();
      }
      return;
    }

    const currentRemoteIds = new Set(
      conference.participants
        .filter((participant) => !participant.isLocal && !participant.soundscapeSource)
        .map((participant) => participant.id),
    );

    if (!participantSoundReadyRef.current) {
      participantSoundReadyRef.current = true;
      previousRemoteParticipantIdsRef.current = currentRemoteIds;
      return;
    }

    const previousRemoteIds = previousRemoteParticipantIdsRef.current;

    for (const participantId of currentRemoteIds) {
      if (!previousRemoteIds.has(participantId)) {
        playNinjitsiSound("connect");
      }
    }
    for (const participantId of previousRemoteIds) {
      if (!currentRemoteIds.has(participantId)) {
        playNinjitsiSound("disconnect");
      }
    }

    previousRemoteParticipantIdsRef.current = currentRemoteIds;
  }, [conference.participants, conference.status]);

  useEffect(() => {
    if (
      conference.status === "joined" &&
      joinDetails.isCreator &&
      !creatorEntrySoundPlayedRef.current
    ) {
      creatorEntrySoundPlayedRef.current = true;
      playNinjitsiSound("initialRoomEnter");
    }
  }, [conference.status, joinDetails.isCreator]);

  useEffect(() => {
    queueMicrotask(() => {
      const pending = readPendingJoin();
      const creatorPassword = readCreatedRoomPassword(roomName);
      setRoomOwnerToken(readCreatedRoomOwnerToken(roomName));

      setJoinDetails(
        pending
          ? { ...pending, videoBackgroundDataUrl: "" }
          : {
              ...EMPTY_JOIN_DETAILS,
              isCreator: creatorPassword !== null,
              password: creatorPassword ?? "",
            },
      );
      setJoinDetailsReady(true);
    });
  }, [roomName]);

  useEffect(() => {
    let cancelled = false;

    if (!roomApiEnabled) {
      queueMicrotask(() => {
        if (!cancelled) {
          setRoomGate({ status: "ready", error: null });
        }
      });

      return () => {
        cancelled = true;
      };
    }

    queueMicrotask(() => {
      if (!cancelled) {
        setRoomGate({ status: "checking", error: null });
      }
    });

    void getRoom(roomName)
      .then((room) => {
        if (cancelled) {
          return;
        }

        setProtectedRoom(room.passwordRequired);
        setRoomGate({ status: "ready", error: null });
      })
      .catch((caughtError) => {
        if (cancelled) {
          return;
        }

        setRoomGate({
          status: "failed",
          error:
            caughtError instanceof RoomApiError
              ? caughtError.message
              : localize(
                  getStoredLocale(),
                  "Could not verify the room with the server.",
                  "Не удалось проверить комнату на сервере.",
                ),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [roomApiEnabled, roomCheckAttempt, roomName]);

  const participantLabel = useMemo(() => {
    const count = participants.length;

    if (locale === "en") {
      return `${count} ${count === 1 ? "participant" : "participants"}`;
    }

    const lastTwoDigits = count % 100;
    const lastDigit = count % 10;
    let noun = "участников";

    if (lastTwoDigits < 11 || lastTwoDigits > 14) {
      if (lastDigit === 1) {
        noun = "участник";
      } else if (lastDigit >= 2 && lastDigit <= 4) {
        noun = "участника";
      }
    }

    return `${count} ${noun}`;
  }, [participants.length, locale]);

  useEffect(() => () => rejoinRequest.current?.abort(), []);

  async function roomCredentials(details: JoinOptions, rejoinSignal?: AbortSignal) {
    const admission = await authorizeRoom(roomName, details.password, details.displayName, rejoinSignal);
    rejoinSignal?.throwIfAborted();
    // Keep the room member on a manual rejoin so subroom membership survives.
    const membership = (rejoinSignal && moduleAdmission) || admission.modules || null;
    setProtectedRoom(admission.room.passwordRequired);
    setEventsToken(admission.eventsToken ?? null);
    setWidgetToken(admission.widgetToken ?? null);
    setModuleAdmission(membership);
    setAudioTelemetryEnabled(admission.audioTelemetry === true);
    setChatMemoryEnabled(admission.chatMemory === true);
    setModuleBackgroundToken(admission.backgroundToken ?? null);
    return {
      roomModuleMember: membership?.id,
      backgroundToken: admission.backgroundToken,
      refreshBackgroundToken: async (signal: AbortSignal) => {
        try {
          return (await authorizeRoom(roomName, details.password, details.displayName, signal)).backgroundToken;
        } catch (error) {
          if (error instanceof RoomApiError && [401, 403, 404].includes(error.status)) return null;
          throw error;
        }
      },
      password: admission.room.passwordManagedByNin ? "" : details.password,
      jitsiToken: admission.jitsiToken,
    };
  }

  async function join(details: JoinOptions) {
    prepareNinjitsiSounds(conference.audioOutputId);
    setJoinDetails(details);

    if (!roomApiEnabled) {
      setProtectedRoom(Boolean(details.password));
    }

    setAdmissionError("");
    setRejoinError("");
    setModuleNotices([]);
    setIsAdmissionBusy(true);

    try {
      const credentials = roomApiEnabled ? await roomCredentials(details) : undefined;
      await conference.join({ ...details, ...credentials });
    } catch (caughtError) {
      setAdmissionError(
        caughtError instanceof RoomApiError
          ? caughtError.message
          : tr(
              "The server did not allow entry to this room.",
              "Сервер не разрешил вход в комнату.",
            ),
      );
    } finally {
      setIsAdmissionBusy(false);
    }
  }

  async function changeModule(body: object) {
    setModuleError("");
    try {
      const state = await moduleRequest(body);
      if (state.notice) {
        const notice = state.notice;
        setModuleNotices(messages => [...messages.slice(-29), {
          id: crypto.randomUUID(), isBot: true, isLocal: true,
          senderId: "nin-modules", senderName: "Nin", text: notice, timestamp: Date.now(),
        }]);
      }
    } catch { setModuleError(tr("Room module update failed.", "Не удалось обновить модуль комнаты.")); }
  }

  function toggleModule(module: ModuleName) {
    if (modules) void changeModule({ action: "toggle", module, enabled: !modules.enabled[module] });
  }

  function moveTile(mode: LayoutMode, slot: number, position: Position) {
    void changeModule({ action: "move", mode, slot, ...position });
  }

  function scopedRecipients(recipientIds?: string[]) {
    if (recipientIds?.length || !modules?.enabled.subrooms) return undefined;
    return participants.filter(participant => !participant.isLocal &&
      permits(modules, localGroup, groupOf(participant.roomModuleMember), "chat")).map(participant => participant.id);
  }

  function sendChat(text: string, recipientIds?: string[], replyTo?: ChatReplyReference) {
    if (!recipientIds?.length && moduleAdmission && /^\/subroom(?:\s|$)/i.test(text.trim())) {
      void changeModule({ action: "command", text });
      return;
    }
    conference.sendChatMessage(text, recipientIds, replyTo, scopedRecipients(recipientIds));
  }

  async function applyRoomPassword(password: string) {
    if (!roomOwnerToken) return;
    const room = await changeRoomPassword(roomName, roomOwnerToken, password);
    setProtectedRoom(room.passwordRequired);
    setJoinDetails(current => ({ ...current, password }));
    rememberCreatedRoom(roomName, password, roomOwnerToken);
  }

  async function hangup() {
    rejoinRequest.current?.abort();
    await conference.leave();
    router.push("/");
  }

  async function rejoin() {
    if (conference.status !== "joined" || rejoinRequest.current) return;
    const controller = new AbortController();
    rejoinRequest.current = controller;
    setIsRejoinBusy(true);
    setRejoinError("");
    prepareNinjitsiSounds(conference.audioOutputId);
    try {
      const credentials = roomApiEnabled ? await roomCredentials(joinDetails, controller.signal) : undefined;
      if (!controller.signal.aborted) await conference.rejoin(credentials);
    } catch (error) {
      if (!controller.signal.aborted) setRejoinError(error instanceof RoomApiError ? error.message :
        tr("Could not rejoin the room.", "Не удалось перезайти в комнату."));
    } finally {
      rejoinRequest.current = null;
      if (!controller.signal.aborted) setIsRejoinBusy(false);
    }
  }

  async function copyLink() {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  }

  function setParticipantVolume(participantId: string, volume: number) {
    setParticipantVolumes((current) => ({
      ...current,
      [participantId]: Math.min(2, Math.max(0, volume)),
    }));
  }

  if (roomGate.status !== "ready") {
    return (
      <main className={styles.room}>
        <div className={styles.roomGate}>
          <Brand />
          {roomGate.status === "checking" ? (
            <>
              <LoaderCircle className={styles.gateSpinner} size={28} />
              <h1>{tr("Checking the room", "Проверяем комнату")}</h1>
              <p>
                {tr(
                  "Verifying the code with the Ninjitsi server.",
                  "Сверяем код с локальным сервером Ninjitsi.",
                )}
              </p>
            </>
          ) : (
            <>
              <WifiOff size={28} />
              <h1>{tr("Could not join", "Войти не получилось")}</h1>
              <p>{roomGate.error}</p>
              <div className={styles.gateActions}>
                <button
                  onClick={() => router.push("/")}
                  type="button"
                >
                  <ArrowLeft size={16} />
                  {tr("Home", "На главную")}
                </button>
                <button
                  className={styles.gatePrimary}
                  onClick={() => setRoomCheckAttempt((attempt) => attempt + 1)}
                  type="button"
                >
                  <RefreshCw size={16} />
                  {tr("Try again", "Проверить снова")}
                </button>
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className={styles.room}>
      <header className={styles.topbar}>
        <div className={styles.roomIdentity}>
          <Brand compact />
          <span className={styles.separator} />
          <div>
            <strong>{roomName}</strong>
            <span>
              {conference.isDemo
                ? tr("interface demo", "демонстрация интерфейса")
                : tr("Jitsi room", "Jitsi-комната")}
            </span>
          </div>
        </div>

        <ConnectionSummary
          participantLabel={participantLabel}
          participants={conference.participantConnections}
          protectedRoom={protectedRoom}
          timer={timer}
        />

        <div className={styles.headerActions}>
          <button onClick={() => void copyLink()} type="button">
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied
              ? tr("Copied", "Скопировано")
              : tr("Copy link", "Скопировать ссылку")}
          </button>
          <button
            aria-label={tr("Rejoin room", "Перезайти в комнату")}
            className={styles.iconButton}
            disabled={conference.status !== "joined" || isRejoinBusy}
            onClick={() => void rejoin()}
            title={tr("Rejoin room", "Перезайти в комнату")}
            type="button"
          >
            {isRejoinBusy || conference.status === "reconnecting"
              ? <LoaderCircle aria-hidden="true" className={styles.gateSpinner} size={16} />
              : <RefreshCw aria-hidden="true" size={16} />}
          </button>
          <SettingsPanel
            audioInputId={conference.audioInputId}
            audioOutputId={conference.audioOutputId}
            busy={conference.isDeviceSwitchBusy}
            localAudioLevel={conference.localAudioLevel}
            localParticipant={conference.participants.find((participant) => participant.isLocal)}
            noiseSuppressionEnabled={conference.noiseSuppressionEnabled}
            noiseSuppressionSupported={conference.noiseSuppressionSupported}
            onAudioInputChange={conference.setAudioInputDevice}
            onAudioOutputChange={conference.setAudioOutputDevice}
            onMarkAudioIncident={telemetryToken && callIsActive ? markAudioIncident : undefined}
            onNoiseSuppressionChange={conference.setNoiseSuppressionEnabled}
            pushToTalkEnabled={ptt.enabled}
            pushToTalkBinding={ptt.binding}
            pushToTalkCapturing={ptt.capturing}
            onPushToTalkChange={ptt.change}
            onPushToTalkCapture={ptt.startCapture}
            onPushToTalkCaptureCancel={ptt.cancelCapture}
            onRoomPasswordChange={roomApiEnabled && roomOwnerToken ? applyRoomPassword : undefined}
            onVideoBackgroundChange={
              conference.setVideoBackgroundEnabled
            }
            onVideoInputChange={conference.setVideoInputDevice}
            roomPassword={
              joinDetails.isCreator ? joinDetails.password : null
            }
            status={conference.status}
            videoBackgroundAvailable={conference.videoBackgroundAvailable}
            videoBackgroundEnabled={conference.videoBackgroundEnabled}
            videoBusy={conference.isVideoBusy}
            videoInputId={conference.videoInputId}
          />
          <button
            aria-label={tr("Fullscreen", "Полноэкранный режим")}
            className={styles.iconButton}
            onClick={() => void toggleFullscreen()}
            title={tr("Fullscreen", "Полноэкранный режим")}
            type="button"
          >
            <Maximize2 size={16} />
          </button>
        </div>
      </header>

      <div className={styles.workspace}>
        <section className={styles.stage}>
          {visibleParticipants.length > 0 ? (
            <VideoGrid
              focusedParticipantId={activeFocusedParticipantId}
              onParticipantClick={setFocusedParticipantId}
              onParticipantVolumeChange={setParticipantVolume}
              participantVolumes={participantVolumes}
              participants={visibleParticipants}
              layout={modules?.enabled.layout ? modules.layout : undefined}
              onMoveTile={moveTile}
              parallax={parallaxEnabled ? SAMPLE_PARALLAX : undefined}
            />
          ) : (
            <div className={styles.emptyStage}>
              <Radio size={26} />
              <span>{tr("Waiting for participants", "Ожидаем участников")}</span>
            </div>
          )}
        </section>

        <ChatSidebar
          disabled={conference.status !== "joined" || Boolean(moduleAdmission && !modules)}
          isSendingAttachment={conference.isSendingAttachment}
          messages={chatMessages}
          memoryAccess={chatMemoryEnabled && moduleAdmission && conference.status === "joined"
            ? { room: roomName, token: moduleAdmission.token, owner: roomOwnerToken } : undefined}
          onSend={sendChat}
          onSendAttachment={(file, recipientIds, content) => conference.sendChatAttachment(file, recipientIds, scopedRecipients(recipientIds), content)}
          participants={participants}
        />
      </div>

      <CallControls
        pushToTalkEnabled={ptt.enabled}
        pushToTalkPressed={ptt.pressed}
        onPushToTalkPress={ptt.press}
        onPushToTalkRelease={ptt.release}
        isAudioBusy={conference.isAudioBusy}
        isAudioMuted={conference.isAudioMuted}
        isScreenShareBusy={conference.isScreenShareBusy}
        isScreenSharing={conference.isScreenSharing}
        isVideoBusy={conference.isVideoBusy}
        isVideoStarting={conference.isVideoStarting}
        isVideoMuted={conference.isVideoMuted}
        localAudioLevel={conference.localAudioLevel}
        onHangup={() => void hangup()}
        onToggleAudio={() => void conference.toggleAudio()}
        onToggleScreenShare={() => void conference.toggleScreenShare()}
        onToggleVideo={() => void conference.toggleVideo()}
      />

      <AudioSinks
        readReceiverStats={conference.readAudioReceiverStats}
        outputDeviceId={conference.audioOutputId}
        participantVolumes={audioVolumes}
        participants={conference.participants}
      />

      <MeetingToasts
        conferenceError={conference.status === "joined" ? rejoinError || conference.error : null}
        widgetError={conference.status === "joined" ? moduleError || roomWidgets.error : undefined}
        botUnavailable={conference.status === "joined" && botChat.unavailable}
        reconnecting={conference.status === "reconnecting"}
      />

      {showJoinOverlay && joinDetailsReady && (
        <JoinOverlay
          error={admissionError || conference.error}
          initialDetails={joinDetails}
          isDemo={conference.isDemo}
          key={`${joinDetails.profileId}-${joinDetails.displayName}-${joinDetails.password}-${conference.status === "failed"}`}
          onJoin={join}
          roomName={roomName}
          status={isAdmissionBusy ? "loading" : conference.status}
        />
      )}
      <RoomWidgets room={roomName} widgets={roomWidgets.widgets} call={roomWidgets.call} avatarDataUrl={joinDetails.avatarDataUrl}/>
      {conference.status === "joined" && (
        <RoomModulesPanel
          state={modules}
          toggle={toggleModule}
          parallaxEnabled={parallaxEnabled}
          onParallaxToggle={() => setParallaxEnabled(enabled => !enabled)}
        />
      )}
    </main>
  );
}
