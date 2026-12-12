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
import { usePushToTalk } from "@/hooks/usePushToTalk";
import { useBotChat } from "@/hooks/useBotChat";
import { useRoomWidgets } from "@/hooks/useRoomWidgets";
import { getStoredLocale, localize, useI18n } from "@/lib/i18n";
import { useJitsiConference } from "@/lib/jitsi/useJitsiConference";
import type { JoinOptions } from "@/lib/jitsi/useJitsiConference";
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
import { AudioSinks } from "./AudioSinks";
import { RoomWidgets } from "./RoomWidgets";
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
  const roomWidgets=useRoomWidgets(roomName,widgetToken,conference.status==='joined',conference.chatMessages);
  const botChat = useBotChat(roomName, eventsToken, conference.status === "joined", conference.chatMessages);
  const chatMessages = useMemo(
    () => [...conference.chatMessages, ...botChat.botMessages, ...roomWidgets.messages]
      .sort((a, b) => a.timestamp - b.timestamp),
    [conference.chatMessages, botChat.botMessages, roomWidgets.messages],
  );
  const roomApiEnabled = useRoomApiEnabled();
  const [joinDetails, setJoinDetails] =
    useState<JoinOptions>(EMPTY_JOIN_DETAILS);
  const [joinDetailsReady, setJoinDetailsReady] = useState(false);
  const [protectedRoom, setProtectedRoom] = useState(false);
  const [roomOwnerToken, setRoomOwnerToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [admissionError, setAdmissionError] = useState("");
  const [isAdmissionBusy, setIsAdmissionBusy] = useState(false);
  const [roomCheckAttempt, setRoomCheckAttempt] = useState(0);
  const [focusedParticipantId, setFocusedParticipantId] = useState<
    string | null
  >(null);
  const [participantVolumes, setParticipantVolumes] = useState<
    Record<string, number>
  >({});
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
    conference.participants.some(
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
        .filter((participant) => !participant.isLocal)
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
    const count = conference.participants.length;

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
  }, [conference.participants.length, locale]);

  async function join(details: JoinOptions) {
    prepareNinjitsiSounds(conference.audioOutputId);
    setJoinDetails(details);

    if (!roomApiEnabled) {
      setProtectedRoom(Boolean(details.password));
    }

    setAdmissionError("");
    setIsAdmissionBusy(true);

    try {
      if (roomApiEnabled) {
        const admission = await authorizeRoom(
          roomName,
          details.password,
          details.displayName,
        );

        setProtectedRoom(admission.room.passwordRequired);
        setEventsToken(admission.eventsToken ?? null);
        setWidgetToken(admission.widgetToken??null);
        await conference.join({
          ...details,
          backgroundToken: admission.backgroundToken,
          refreshBackgroundToken: async (signal) => {
            try {
              return (await authorizeRoom(roomName, details.password, details.displayName, signal)).backgroundToken;
            } catch (error) {
              if (error instanceof RoomApiError && [401, 403, 404].includes(error.status)) return null;
              throw error;
            }
          },
          password: admission.room.passwordManagedByNin ? "" : details.password,
          jitsiToken: admission.jitsiToken,
        });
      } else {
        await conference.join(details);
      }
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

  async function applyRoomPassword(password: string) {
    if (!roomOwnerToken) return;
    const room = await changeRoomPassword(roomName, roomOwnerToken, password);
    setProtectedRoom(room.passwordRequired);
    setJoinDetails(current => ({ ...current, password }));
    rememberCreatedRoom(roomName, password, roomOwnerToken);
  }

  async function hangup() {
    await conference.leave();
    router.push("/");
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
          {conference.participants.length > 0 ? (
            <VideoGrid
              focusedParticipantId={activeFocusedParticipantId}
              onParticipantClick={setFocusedParticipantId}
              onParticipantVolumeChange={setParticipantVolume}
              participantVolumes={participantVolumes}
              participants={conference.participants}
            />
          ) : (
            <div className={styles.emptyStage}>
              <Radio size={26} />
              <span>{tr("Waiting for participants", "Ожидаем участников")}</span>
            </div>
          )}
        </section>

        <ChatSidebar
          disabled={conference.status !== "joined"}
          isSendingAttachment={conference.isSendingAttachment}
          messages={chatMessages}
          onSend={conference.sendChatMessage}
          onSendAttachment={conference.sendChatAttachment}
          participants={conference.participants}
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
        participantVolumes={participantVolumes}
        participants={conference.participants}
      />

      <MeetingToasts
        conferenceError={conference.status === "joined" ? conference.error : null}
        widgetError={conference.status === "joined" ? roomWidgets.error : undefined}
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
    </main>
  );
}
