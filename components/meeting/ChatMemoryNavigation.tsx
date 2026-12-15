"use client";

import { useState, type FormEvent } from "react";
import { Archive, ArrowLeft, ChevronRight, Link2, Pin, Plus, Unplug } from "lucide-react";
import type { ChatMemory } from "@/hooks/useChatMemory";
import { useI18n } from "@/lib/i18n";
import styles from "./ChatSidebar.module.css";

export function memoryInviteFromUrl() {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(location.hash.slice(1)).get("chat-memory") ?? "";
}

export function ChatMemoryNavigation({ memory, canManage, onThread, initialInvite, onInviteAccepted }: {
  memory: ChatMemory;
  canManage: boolean;
  onThread: (id: string | null) => void;
  initialInvite: string;
  onInviteAccepted: () => void;
}) {
  const { tr } = useI18n();
  const [title, setTitle] = useState("");
  const [inviteValue, setInviteValue] = useState(initialInvite);
  const [shareLink, setShareLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = memory.data;
  const showPicker = canManage && (!data?.attached || !data.archive || showConnect);

  async function act(task: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await task(); }
    catch (error) {
      setError(error instanceof Error && error.message === "invite"
        ? tr("This invite has expired or was already used.", "Приглашение просрочено или уже использовано.")
        : tr("The request failed. Try again.", "Запрос не удался. Попробуйте снова."));
    } finally { setBusy(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    void act(async () => {
      const archive = data?.archive;
      const result = await memory.change(showPicker || !archive ? { action: "create", title } : { action: "thread", archive: archive.id, title });
      setTitle("");
      setShowConnect(false);
      if (result.thread) onThread(result.thread);
    });
  }

  function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteValue.trim() || busy) return;
    void act(async () => {
      const input = inviteValue.trim();
      const invite = input.includes("#") ? new URLSearchParams(input.split("#")[1]).get("chat-memory") : input;
      await memory.change({ action: "redeem", invite });
      if (memoryInviteFromUrl()) {
        const url = new URL(location.href);
        const fragment = new URLSearchParams(url.hash.slice(1));
        fragment.delete("chat-memory");
        url.hash = fragment.toString();
        history.replaceState(history.state, "", url);
      }
      setInviteValue("");
      onInviteAccepted();
    });
  }

  if (!data) return <div className={styles.memoryPane}>{tr("Loading chat memory…", "Загружаем память чатов…")}</div>;

  return (
    <div className={styles.memoryPane} aria-label={tr("Chat memory", "Память чатов")}>
      {data.archive && !showPicker && (
        <>
          <div className={styles.memoryHeading}>
            <Archive size={14} /> <strong>{data.archive.title}</strong>
            {canManage && <button type="button" title={tr("Change archive", "Сменить архив")} aria-label={tr("Change archive", "Сменить архив")} onClick={() => { setShowConnect(true); setTitle(""); }}><Unplug size={15} /></button>}
          </div>
          <div className={styles.memoryThreads}>
            {data.threads.map(thread => <div key={thread.id} className={styles.memoryThreadRow}>
              <button type="button" onClick={() => onThread(thread.id)}>
                {thread.pinned && !data.archive?.owner && <Pin size={12} aria-hidden="true" />}<span>{thread.title}</span>
                {thread.unread > 0 && <small aria-label={tr("Unread", "Непрочитанные")}>{thread.unread}</small>}<ChevronRight size={14} />
              </button>
              {data.archive?.owner && <button type="button" aria-pressed={thread.pinned} disabled={busy}
                aria-label={`${tr("Pin thread", "Закрепить тред")} · ${thread.title}`}
                title={thread.pinned ? tr("Unpin thread", "Открепить тред") : tr("Pin thread", "Закрепить тред")}
                onClick={() => void act(() => memory.change({ action: "pin", archive: data.archive?.id, thread: thread.id, pinned: !thread.pinned }))}><Pin size={13} /></button>}
            </div>)}
          </div>
          <form onSubmit={create} className={styles.memoryForm}>
            <input aria-label={tr("New thread", "Новый тред")} placeholder={tr("New thread", "Новый тред")} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />
            <button type="submit" disabled={busy || !title.trim()} aria-label={tr("Create thread", "Создать тред")}><Plus size={16} /></button>
          </form>
          {data.archive.owner && <button className={styles.memoryAction} disabled={busy} type="button" onClick={() => void act(async () => {
            const invite = await memory.invite();
            const link = `${location.origin}${location.pathname}#chat-memory=${invite}`;
            setShareLink(link);
            setCopied(await navigator.clipboard?.writeText(link).then(() => true, () => false) ?? false);
          })}><Link2 size={14} /> {tr("Invite to archive", "Пригласить в архив")}</button>}
          {shareLink && <input className={styles.inviteLink} aria-label={tr("Invite link", "Ссылка-приглашение")} readOnly value={shareLink} onFocus={event => event.currentTarget.select()} />}
          {copied && <span role="status">{tr("Invite link copied", "Ссылка-приглашение скопирована")}</span>}
        </>
      )}
      {showPicker && (
        <>
          <div className={styles.memoryHeading}>
            {showConnect && <button type="button" aria-label={tr("Back to threads", "Назад к тредам")} onClick={() => { setShowConnect(false); setTitle(""); }}><ArrowLeft size={15} /></button>}
            <strong>{tr("Connect an archive", "Подключить архив")}</strong>
          </div>
          <div className={styles.memoryThreads}>
            {data.archives.map(archive => <button key={archive.id} type="button" disabled={busy} onClick={() => void act(async () => {
              await memory.change({ action: "attach", archive: archive.id });
              setShowConnect(false); setTitle(""); setShareLink(""); setCopied(false);
            })}><span>{archive.title}</span><ChevronRight size={14} /></button>)}
          </div>
          <form onSubmit={create} className={styles.memoryForm}>
            <input aria-label={tr("New archive", "Новый архив")} placeholder={tr("New archive", "Новый архив")} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} />
            <button type="submit" disabled={busy || !title.trim()} aria-label={tr("Create archive", "Создать архив")}><Plus size={16} /></button>
          </form>
          {data.attached && <button className={styles.memoryAction} disabled={busy} type="button" onClick={() => void act(async () => {
            await memory.change({ action: "detach" });
            setShowConnect(false); setTitle(""); setShareLink(""); setCopied(false);
          })}><Unplug size={14} /> {tr("Disconnect archive", "Отключить архив")}</button>}
        </>
      )}
      {(!data.archive || inviteValue) && <form onSubmit={redeem} className={styles.memoryForm}>
        <input aria-label={tr("Archive invitation", "Приглашение в архив")} placeholder={tr("Archive invitation", "Приглашение в архив")} value={inviteValue} maxLength={512} onChange={event => setInviteValue(event.target.value)} />
        <button type="submit" disabled={busy || !inviteValue.trim()}>{tr("Accept", "Принять")}</button>
      </form>}
      {error && <span role="alert" className={styles.chatError}>{error}</span>}
    </div>
  );
}
