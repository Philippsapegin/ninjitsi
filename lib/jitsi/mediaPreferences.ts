export interface MediaPreferences {
  audioInputId: string;
  audioOutputId: string;
  noiseSuppressionEnabled: boolean;
  videoInputId: string;
}

const MEDIA_PREFERENCES_KEY = "ninjitsi.mediaPreferences";

export function readPushToTalkPreference() {
  try { return localStorage.getItem("ninjitsi.pushToTalk") === "true"; } catch { return false; }
}

export type PushToTalkBinding =
  | { kind: "key"; code: string; label: string }
  | { kind: "mouse"; button: number };

const PTT_BINDING_KEY = "ninjitsi.pushToTalkBinding";
export const DEFAULT_PTT_BINDING: PushToTalkBinding = { kind: "key", code: "Space", label: "Space" };

export function readPushToTalkBinding(): PushToTalkBinding {
  try {
    const binding = JSON.parse(localStorage.getItem(PTT_BINDING_KEY) ?? "null");
    if (binding?.kind === "key" && typeof binding.code === "string" && binding.code.length > 0 &&
        binding.code !== "Escape" && typeof binding.label === "string" && binding.label.length > 0) {
      return { kind: "key", code: binding.code, label: binding.label };
    }
    if (binding?.kind === "mouse" && Number.isInteger(binding.button) && binding.button >= 0 && binding.button <= 4) {
      return { kind: "mouse", button: binding.button };
    }
  } catch { /* Optional. */ }
  return DEFAULT_PTT_BINDING;
}

export function savePushToTalkBinding(binding: PushToTalkBinding) {
  try { localStorage.setItem(PTT_BINDING_KEY, JSON.stringify(binding)); } catch { /* Optional. */ }
}

export const DEFAULT_MEDIA_PREFERENCES: MediaPreferences = {
  audioInputId: "",
  audioOutputId: "",
  noiseSuppressionEnabled: false,
  videoInputId: "",
};

export function readMediaPreferences(): MediaPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_MEDIA_PREFERENCES;
  }

  try {
    const parsed = JSON.parse(
      localStorage.getItem(MEDIA_PREFERENCES_KEY) ?? "{}",
    ) as Partial<MediaPreferences>;

    return {
      audioInputId:
        typeof parsed.audioInputId === "string" ? parsed.audioInputId : "",
      audioOutputId:
        typeof parsed.audioOutputId === "string" ? parsed.audioOutputId : "",
      noiseSuppressionEnabled: Boolean(parsed.noiseSuppressionEnabled),
      videoInputId:
        typeof parsed.videoInputId === "string" ? parsed.videoInputId : "",
    };
  } catch {
    return DEFAULT_MEDIA_PREFERENCES;
  }
}

export function saveMediaPreferences(preferences: MediaPreferences) {
  localStorage.setItem(MEDIA_PREFERENCES_KEY, JSON.stringify(preferences));
}
