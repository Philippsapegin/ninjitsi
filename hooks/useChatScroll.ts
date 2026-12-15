"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/lib/jitsi/types";

type ScrollState = { top: number; follow: boolean; head?: string; tail?: string; headTop: number; firstUnread?: string; unread: number };

export function useChatScroll(key: string, messages: ChatMessage[], visible: boolean) {
  const listRef = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, ScrollState>());
  const previous = useRef<{ key: string; list: HTMLDivElement } | null>(null);
  const [unread, setUnread] = useState<{ key: string; count: number; first?: string }>({ key, count: 0 });
  const [following, setFollowing] = useState(true);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !visible) return;
    const saved = positions.current.get(key) ?? { top: 0, follow: true, headTop: 0, unread: 0 };
    const head = messages[0]?.id;
    const tail = messages.at(-1)?.id;
    const positionInList = (element: HTMLElement) => element.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const first = list.querySelector<HTMLElement>("[data-chat-message]");
    if (saved.follow) list.scrollTop = list.scrollHeight;
    else {
      const oldHead = saved.head && saved.head !== head && list.querySelector<HTMLElement>(`[data-chat-message="${CSS.escape(saved.head)}"]`);
      const restore = previous.current?.key !== key || previous.current?.list !== list;
      if (oldHead) list.scrollTop = saved.top + positionInList(oldHead) - saved.headTop;
      else if (restore) list.scrollTop = saved.top;
      const oldTail = messages.findIndex(message => message.id === saved.tail);
      if (oldTail >= 0 && tail !== saved.tail) {
        const incoming = messages.slice(oldTail + 1).filter(message => !message.isLocal);
        saved.unread += incoming.length;
        saved.firstUnread ??= incoming[0]?.id;
      }
    }
    positions.current.set(key, { ...saved, top: list.scrollTop, head, tail, headTop: first ? positionInList(first) : 0 });
    previous.current = { key, list };
    setFollowing(saved.follow);
    setUnread(current => current.key === key && current.count === saved.unread && current.first === saved.firstUnread
      ? current : { key, count: saved.unread, first: saved.firstUnread });
  }, [key, messages, visible]);

  function onScroll(list: HTMLDivElement) {
    const saved = positions.current.get(key);
    if (!saved || !visible) return;
    saved.top = list.scrollTop;
    saved.follow = list.scrollHeight - list.clientHeight - list.scrollTop <= 32;
    setFollowing(saved.follow);
    if (saved.follow && saved.unread) {
      saved.unread = 0;
      saved.firstUnread = undefined;
      setUnread({ key, count: 0 });
    }
  }

  function jumpToLatest() {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    onScroll(list);
  }

  return { listRef, following, onScroll, jumpToLatest, unread: unread.key === key ? unread.count : 0, firstUnread: unread.key === key ? unread.first : undefined };
}
