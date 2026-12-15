"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getStoredLocale } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/jitsi/types";

type Archive = { id: string; title: string };
export type MemoryThread = { id: string; title: string; latest: number; unread: number; lastRead: number; pinned: boolean };
type MemoryMessage = ChatMessage & { seq: number };
type MemoryPage = { thread: string; messages: MemoryMessage[]; more: boolean };
type Snapshot = {
  attached: boolean;
  archive: (Archive & { owner: boolean }) | null;
  archives: Archive[];
  threads: MemoryThread[];
  page?: MemoryPage;
};
type History = { messages: MemoryMessage[]; more: boolean };
const EMPTY_HISTORY: History = { messages: [], more: false };

function deviceSecret() {
  const key = "ninjitsi.chat-memory.device";
  const saved = localStorage.getItem(key);
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(key, secret);
  return secret;
}

export function useChatMemory(room: string, token: string | null, owner: string | null, viewing: boolean, selected: string | null) {
  const [snapshot, setSnapshot] = useState<{ token: string; data: Snapshot } | null>(null);
  const [histories, setHistories] = useState<Record<string, History>>({});
  const historyCache = useRef(new Map<string, History>());
  const revision = useRef(0);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const data = token && snapshot?.token === token ? snapshot.data : null;
  const archive = data?.archive?.id;
  const thread = data?.threads.find(item => item.id === selected);
  const historyKey = token && archive && thread ? `${room}:${archive}:${thread.id}` : "";

  const request = useCallback(async <T>(params?: URLSearchParams, body?: object, signal?: AbortSignal): Promise<T> => {
    if (!token) throw new Error("admission");
    const query = params?.size ? `?${params}` : "";
    const response = await fetch(`/api/v1/rooms/${encodeURIComponent(room)}/chat-memory${query}`, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body), signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Ninjitsi-Chat-Memory": deviceSecret(),
        "X-Ninjitsi-Locale": getStoredLocale(),
        ...(owner && { "X-Ninjitsi-Room-Owner": owner }),
        ...(body && { "Content-Type": "application/json" }),
      },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "request");
    return result as T;
  }, [room, token, owner]);

  const merge = useCallback((key: string, page: MemoryPage, mode: "older" | "newer" | "initial") => {
    const previous = historyCache.current.get(key) ?? EMPTY_HISTORY;
    if (page.messages.length === 0 && mode === "newer") return;
    const messages = new Map(previous.messages.map(message => [message.seq, message]));
    for (const message of page.messages) messages.set(message.seq, message);
    const history = { messages: [...messages.values()].sort((a, b) => a.seq - b.seq), more: mode === "newer" ? previous.more : page.more };
    historyCache.current.set(key, history);
    setHistories(current => ({ ...current, [key]: history }));
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const started = revision.current;
    const result = await request<Snapshot>(undefined, undefined, signal);
    if (!signal?.aborted && started === revision.current) setSnapshot({ token, data: result });
  }, [request, token]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await refresh(controller.signal); } catch { /* Retry after a temporary disconnect. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1800);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh, token]);

  const threadId = thread?.id;
  useEffect(() => {
    if (!viewing || !threadId || !historyKey || !archive) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 1000;
      const last = historyCache.current.get(historyKey)?.messages.at(-1)?.seq;
      const params = new URLSearchParams({ thread: threadId });
      if (last !== undefined) params.set("after", String(last));
      try {
        const result = await request<Snapshot>(params, undefined, controller.signal);
        if (!controller.signal.aborted && result.archive?.id === archive && result.page?.thread === threadId) {
          merge(historyKey, result.page, last === undefined ? "initial" : "newer");
          if (last !== undefined && result.page.more) delay = 50;
        }
      } catch { /* Leave the conversation visible while reconnecting. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, delay);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [threadId, historyKey, archive, viewing, request, merge]);

  async function change(body: object) {
    if (!token) throw new Error("admission");
    const result = await request<Snapshot & { thread?: string }>(undefined, body);
    revision.current += 1;
    setSnapshot({ token, data: result });
    return result;
  }

  async function loadOlder() {
    const before = historyCache.current.get(historyKey)?.messages[0]?.seq;
    if (!threadId || before === undefined) return;
    const result = await request<Snapshot>(new URLSearchParams({ thread: threadId, before: String(before) }));
    if (result.archive?.id === archive && result.page?.thread === threadId) merge(historyKey, result.page, "older");
  }

  async function send(text: string, replyTo?: string) {
    if (!archive || !threadId) throw new Error("thread");
    const key = JSON.stringify([archive, threadId, text, replyTo]);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    await request(undefined, { action: "send", archive, thread: threadId, id: pending.current.id, text, reply: replyTo });
    pending.current = null;
  }

  const markRead = useCallback(async (seq: number) => {
    if (!archive || !threadId) return;
    await request(undefined, { action: "read", archive, thread: threadId, seq });
  }, [archive, threadId, request]);

  return {
    data, thread, history: histories[historyKey] ?? EMPTY_HISTORY, change, loadOlder, send, markRead,
    async invite() { return (await request<{ invite: string }>(undefined, { action: "invite", archive })).invite; },
  };
}

export type ChatMemory = ReturnType<typeof useChatMemory>;
