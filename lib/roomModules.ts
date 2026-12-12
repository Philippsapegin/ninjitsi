export const ROOM_MODULE_MEMBER = "ninjitsiRoomModuleMember";
export const SOUNDSCAPE_SOURCE = "ninjitsiSoundscapeSource";
export const MAIN_SUBROOM = "main";

export type ModuleName = "soundscape" | "layout" | "subrooms";
export type LayoutMode = "grid" | "stage";
export type Position = { x: number; y: number };
export type RoomModulesAdmission = { id: string; token: string };

export interface RoomModulesState {
  epoch: string;
  version: number;
  member: string;
  enabled: Record<ModuleName, boolean>;
  layout: Record<LayoutMode, Record<number, Position>>;
  groups: Record<string, string>;
  rules: Record<string, number>;
  membership: Record<string, string>;
  sources: Record<string, { group: string | null; status: "off" | "connecting" | "connected" | "unavailable"; endpoint?: string }>;
  notice?: string;
}

const CHANNEL = { audio: 1, video: 2, chat: 4 };

export function subroomOf(state: RoomModulesState, member?: string) {
  return (member && Object.hasOwn(state.membership, member) && state.membership[member]) || MAIN_SUBROOM;
}

export function permits(state: RoomModulesState | null, from: string, to: string, channel: keyof typeof CHANNEL) {
  if (!state?.enabled.subrooms) return true;
  return Boolean((state.rules[`${from}:${to}`] ?? (from === to ? 7 : 0)) & CHANNEL[channel]);
}
