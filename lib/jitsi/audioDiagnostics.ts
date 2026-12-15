import type { JitsiTrackLike } from "./types";

export interface AudioDiagnostic { at: string; participantId: string; [key: string]: unknown }
const samples: AudioDiagnostic[] = [];
const listeners = new Set<(sample: AudioDiagnostic) => void>();

export function diagnosticAudioTrackId(track: JitsiTrackLike) {
  return track.getTrack?.()?.id ?? String(track.getId?.() ?? "");
}

export function observeAudioDiagnostics(listener: (sample: AudioDiagnostic) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function recordAudioDiagnostic(participantId: string, values: Record<string, unknown>) {
  const sample = { at: new Date().toISOString(), participantId, ...values };
  samples.push(sample);
  if (samples.length > 600) samples.shift();
  for (const listener of listeners) listener(sample);
}

export function downloadAudioDiagnostics() {
  const blob = new Blob([JSON.stringify({ version: 1, samples }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ninjitsi-audio-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
