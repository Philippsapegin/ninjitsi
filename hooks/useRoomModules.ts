"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RoomProfileBackgrounds } from "@/lib/jitsi/profileBackgrounds";
import type { RoomModulesAdmission, RoomModulesState } from "@/lib/roomModules";

export function useRoomModules(room: string, admission: RoomModulesAdmission | null, active: boolean) {
  const [snapshot, setSnapshot] = useState<{ token: string; state: RoomModulesState } | null>(null);
  const token = admission?.token;
  const currentToken = useRef(token);

  const request = useCallback(async (body?: object, signal?: AbortSignal) => {
    if (!token) throw new Error("Room modules are unavailable");
    const response = await fetch(`/api/v1/rooms/${encodeURIComponent(room)}/modules`, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal,
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    });
    if (!response.ok) throw new Error("Room module request failed");
    const state = await response.json() as RoomModulesState;
    if (currentToken.current === token) {
      setSnapshot(previous => previous?.token === token && previous.state.epoch === state.epoch && previous.state.version >= state.version
        ? previous : { token, state });
    }
    return state;
  }, [room, token]);

  useEffect(() => {
    currentToken.current = token;
    if (!active || !token) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await request(undefined, controller.signal); } catch { /* Retry while the attendee remains connected. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 950);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, request, token]);

  return { state: token && snapshot?.token === token ? snapshot.state : null, request };
}

export function useSubroomOverlays(room: string, token: string | null, state: RoomModulesState | null) {
  const [loaded, setLoaded] = useState<{ key: string; urls: Record<string, string> } | null>(null);
  const key = state?.enabled.subrooms ? [...new Set(Object.values(state.groups).filter(value => /^[a-f0-9]{64}$/.test(value)))].sort().join(",") : "";
  useEffect(() => {
    if (!key || !token) return;
    const ids = key.split(",");
    const wanted = new Set<string>();
    const sync = () => {
      const urls: Record<string, string> = {};
      for (const id of ids) {
        const url = assets.get(id, wanted);
        if (url) urls[id] = url;
      }
      setLoaded({ key, urls });
    };
    const assets = new RoomProfileBackgrounds(room, token, sync);
    for (const id of ids) assets.get(id, wanted);
    return () => assets.close();
  }, [key, room, token]);
  return loaded?.key === key ? loaded.urls : undefined;
}
