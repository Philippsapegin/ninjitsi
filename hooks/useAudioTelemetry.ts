"use client";

import { useCallback, useEffect, useRef } from "react";
import { diagnosticAudioTrackId, observeAudioDiagnostics } from "@/lib/jitsi/audioDiagnostics";
import type { MeetingStatus, ParticipantView } from "@/lib/jitsi/types";

const SAMPLE_INTERVAL = 8_000;
const RTP_FIELDS = ["ssrc", "packetsReceived", "packetsLost", "bytesReceived", "totalAudioEnergy",
  "totalSamplesDuration", "concealedSamples", "jitter", "graphPeak"];
const PLAYER_FIELDS = ["receiverStats", "mode", "context", "trackState", "sourcePaused", "outputPaused",
  "nativeMuted", "signalledMuted", "volume", "action"];

type Source = {
  participants: ParticipantView[];
  status: MeetingStatus;
  microphoneMuted: boolean;
  readTransport: () => "p2p" | "jvb" | "unknown";
};

function browser() {
  const agent = navigator.userAgent;
  if (/Firefox\//.test(agent)) return "firefox";
  if (/(?:Chromium|Chrome|Edg)\//.test(agent)) return "chromium";
  return /Safari\//.test(agent) ? "safari" : "other";
}

export function useAudioTelemetry(room: string, token: string | null, active: boolean, source: Source) {
  const current = useRef(source);
  const markSession = useRef<(() => string) | null>(null);
  useEffect(() => { current.current = source; }, [source]);

  useEffect(() => {
    if (!active || !token) return;
    const session = crypto.randomUUID();
    const browserName = browser();
    const began = performance.now();
    const endpoint = `/api/v1/rooms/${encodeURIComponent(room)}/audio-telemetry`;
    const records = new Map<string, { at: number; values: Record<string, unknown> }>();
    let sending = false;
    let markerElapsed: number | null = null;
    const elapsed = () => Math.floor((performance.now() - began) / 1000);
    const unobserve = observeAudioDiagnostics(sample => {
      if (typeof sample.trackId !== "string" || !sample.trackId) return;
      const key = `${sample.participantId}:${sample.trackId}`;
      const values = { ...records.get(key)?.values };
      if (sample.receiverStats === "missing") for (const field of RTP_FIELDS) delete values[field];
      for (const field of [...RTP_FIELDS, ...PLAYER_FIELDS]) {
        if (sample[field] !== undefined) values[field] = sample[field];
      }
      records.set(key, { values, at: performance.now() });
    });

    function flush() {
      const { participants, status, microphoneMuted, readTransport } = current.current;
      const receiver = participants.find(participant => participant.isLocal)?.id;
      if (sending || !receiver) return;
      const cutoff = performance.now() - SAMPLE_INTERVAL * 2;
      for (const [key, record] of records) if (record.at < cutoff) records.delete(key);
      const peers = participants.filter(participant => !participant.isLocal).slice(0, 64).map(participant => {
        const tracks = participant.audioTracks ?? (participant.audioTrack ? [participant.audioTrack] : []);
        return { id: participant.id, muted: participant.audioMuted, tracks: tracks.slice(0, 2).flatMap(track => {
          const id = diagnosticAudioTrackId(track);
          if (!id) return [];
          const record = records.get(`${participant.id}:${id}`);
          const values = { ...record?.values };
          if (record) delete record.values.action;
          return [{ id, ...values }];
        }) };
      });
      const markedAt = markerElapsed;
      markerElapsed = null;
      sending = true;
      void fetch(endpoint, {
        method: "POST", keepalive: true,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ session, receiver, browser: browserName, status, microphoneMuted, peers,
          visible: document.visibilityState === "visible", transport: readTransport(),
          elapsed: markedAt ?? elapsed(), marker: markedAt !== null }),
      }).then(response => {
        if (!response.ok && markerElapsed === null) markerElapsed = markedAt;
      }).catch(() => {
        if (markerElapsed === null) markerElapsed = markedAt;
      }).finally(() => { sending = false; });
    }

    markSession.current = () => {
      markerElapsed = elapsed();
      const time = new Date().toISOString();
      const marker = `${room} · ${Math.floor(markerElapsed / 60)}:${String(markerElapsed % 60).padStart(2, "0")} · ${session} · ${time}`;
      flush();
      return marker;
    };
    const timer = window.setInterval(flush, SAMPLE_INTERVAL);
    flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", flush);
      unobserve();
      markSession.current = null;
    };
  }, [room, token, active]);

  return useCallback(() => markSession.current?.() ?? "", []);
}
