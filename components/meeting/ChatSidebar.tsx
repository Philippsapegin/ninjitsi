"use client";

import {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  FormEvent,
  Fragment,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Paperclip,
  Send,
  Users,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type {
  ChatAttachment,
  ChatAttachmentContent,
  ChatMessage,
  ParticipantView,
  ChatReplyReference,
} from "@/lib/jitsi/types";
import { MAX_CHAT_ATTACHMENT_SIZE } from "@/lib/jitsi/useJitsiConference";
import { useChatMemory } from "@/hooks/useChatMemory";
import { useChatScroll } from "@/hooks/useChatScroll";
import { playNinjitsiSound } from "@/lib/sounds";
import { ChatMemoryNavigation, memoryInviteFromUrl } from "./ChatMemoryNavigation";
import styles from "./ChatSidebar.module.css";

interface ChatSidebarProps {
  disabled: boolean;
  isSendingAttachment: boolean;
  messages: ChatMessage[];
  onSend: (
    text: string,
    recipientIds?: string[],
    replyTo?: ChatReplyReference,
  ) => void;
  onSendAttachment: (
    file: File,
    recipientIds?: string[],
    content?: ChatAttachmentContent,
  ) => Promise<void | boolean>;
  participants: ParticipantView[];
  memoryAccess?: { room: string; token: string; owner: string | null };
}

const EMPTY_MESSAGES: ChatMessage[] = [];

function ClipboardPreview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" ref={image} />;
}

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

function formatFileSize(size: number, locale: "en" | "ru") {
  if (size < 1024) {
    return `${size} ${locale === "ru" ? "Б" : "B"}`;
  }

  if (size < 1024 * 1024) {
    return `${Math.round(size / 1024)} ${locale === "ru" ? "КБ" : "KB"}`;
  }

  return `${(size / 1024 / 1024).toFixed(1)} ${locale === "ru" ? "МБ" : "MB"}`;
}

function Attachment({
  attachment,
  onPreview,
}: {
  attachment: ChatAttachment;
  onPreview: (attachment: ChatAttachment) => void;
}) {
  const { locale, tr } = useI18n();
  const isImage = attachment.mimeType.startsWith("image/");

  if (isImage) {
    return (
      <button
        aria-label={`${tr("Open image", "Открыть изображение")} ${attachment.name}`}
        className={`${styles.attachment} ${styles.imageAttachment}`}
        onClick={() => onPreview(attachment)}
        type="button"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt={attachment.name} src={attachment.dataUrl} />
      </button>
    );
  }

  return (
    <a
      className={styles.attachment}
      download={attachment.name}
      href={attachment.dataUrl}
      title={`${tr("Download", "Скачать")} ${attachment.name}`}
    >
      <FileText size={18} />
      <span>
        <strong>{attachment.name}</strong>
        <small>{formatFileSize(attachment.size, locale)}</small>
      </span>
    </a>
  );
}

export function ChatSidebar({
  disabled,
  isSendingAttachment,
  messages: liveMessages,
  onSend,
  onSendAttachment,
  participants,
  memoryAccess,
}: ChatSidebarProps) {
  const { locale, tr } = useI18n();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingImages, setPendingImages] = useState<Record<string, File | undefined>>({});
  const [initialInvite, setInitialInvite] = useState(memoryInviteFromUrl);
  const [memorySelected, setMemorySelected] = useState(Boolean(initialInvite));
  const [selectedThread, setSelectedThread] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [composerError, setComposerError] = useState("");
  const [open, setOpen] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [recipientMenuOpen, setRecipientMenuOpen] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [replies, setReplies] = useState<Record<string, ChatReplyReference | undefined>>({});
  const [resetRecipientsAfterSend, setResetRecipientsAfterSend] =
    useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [previewAttachment, setPreviewAttachment] =
    useState<ChatAttachment | null>(null);
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<string[]>(
    [],
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recipientPickerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previousLiveTail = useRef(liveMessages.at(-1)?.id);
  const lastRead = useRef<{ key: string; seq: number } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const remoteParticipants = participants.filter(
    (participant) => !participant.isLocal,
  );
  const selectedRecipients = remoteParticipants.filter((participant) =>
    selectedRecipientIds.includes(participant.id),
  );
  const recipientUnavailable =
    selectedRecipientIds.length > 0 &&
    selectedRecipients.length !== selectedRecipientIds.length;
  const memory = useChatMemory(memoryAccess?.room ?? "", memoryAccess?.token ?? null, memoryAccess?.owner ?? null, open && memorySelected, selectedThread);
  const memoryAvailable = Boolean(memoryAccess && (memoryAccess.owner || memory.data?.attached || initialInvite));
  const showingMemory = memorySelected && memoryAvailable;
  const inThread = showingMemory && Boolean(memory.thread);
  const messages = showingMemory ? inThread ? memory.history.messages : EMPTY_MESSAGES : liveMessages;
  const conversation = inThread ? `memory:${memory.thread?.id}` : "live";
  const recipientKey = (ids: string[]) => ids.length ? `live:${[...ids].sort().join(",")}` : "live";
  const draftKey = showingMemory ? conversation : recipientKey(selectedRecipientIds);
  const draft = drafts[draftKey] ?? "";
  const replyTo = replies[draftKey];
  const pendingImage = pendingImages[draftKey];
  const { listRef, following, onScroll, jumpToLatest, unread, firstUnread } = useChatScroll(conversation, messages, open && (!showingMemory || inThread));
  const latestMemorySeq = memory.history.messages.at(-1)?.seq;
  const { markRead } = memory;

  function setDraft(value: string, key = draftKey) { setDrafts(current => ({ ...current, [key]: value })); }
  function setReplyTo(value: ChatReplyReference | undefined, key = draftKey) { setReplies(current => ({ ...current, [key]: value })); }
  function setPendingImage(value: File | undefined, key = draftKey) { setPendingImages(current => ({ ...current, [key]: value })); }

  useEffect(() => {
    if (!open || !inThread || !following || !latestMemorySeq ||
      (lastRead.current?.key === conversation && lastRead.current.seq >= latestMemorySeq)) return;
    const marker = { key: conversation, seq: latestMemorySeq };
    lastRead.current = marker;
    void markRead(latestMemorySeq).catch(() => {
      if (lastRead.current === marker) lastRead.current = null;
    });
  }, [conversation, following, inThread, latestMemorySeq, markRead, open]);

  useEffect(() => {
    const previous = previousLiveTail.current;
    const oldIndex = liveMessages.findIndex(message => message.id === previous);
    const addedCount = previous && oldIndex < 0 ? 0 : liveMessages.slice(oldIndex + 1).filter(message => !message.isLocal).length;
    previousLiveTail.current = liveMessages.at(-1)?.id;
    if ((!open || showingMemory) && addedCount > 0) {
      setUnreadCount((current) => current + addedCount);
      for (let index = 0; index < addedCount; index += 1) {
        playNinjitsiSound("message");
      }
    }
  }, [liveMessages, open, showingMemory]);

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!recipientMenuOpen) {
      return;
    }

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !recipientPickerRef.current?.contains(event.target)
      ) {
        setRecipientMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", closeOnOutsideClick);
    return () =>
      document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [recipientMenuOpen]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if ((!draft.trim() && !pendingImage) || disabled || busy || (!showingMemory && recipientUnavailable)) {
      return;
    }

    setBusy(true);
    setComposerError("");
    try {
      const recipients = selectedRecipients.map(participant => participant.id);
      if (inThread) await memory.send(draft, replyTo?.messageId);
      else if (pendingImage) {
        const sent = await onSendAttachment(pendingImage, recipients, { text: draft, replyTo });
        if (sent === false) return;
      } else onSend(draft, recipients, replyTo);
      setDraft("");
      setPendingImage(undefined);
      setReplyTo(undefined);
      setActiveMessageId(null);
      if (!showingMemory && resetRecipientsAfterSend) {
        setSelectedRecipientIds([]);
        setResetRecipientsAfterSend(false);
      }
    } catch { setComposerError(tr("Message could not be sent. Try again.", "Сообщение не отправилось. Попробуйте снова.")); }
    finally { setBusy(false); }
  }

  function recallLastMessage() {
    const message = messages.findLast((item) =>
      item.isLocal && !item.isBot && !item.attachments?.length && Boolean(item.text.trim()),
    );
    if (!message) return false;
    const recipients = message.isPrivate ? message.recipientIds ?? [] : [];
    if (message.isPrivate && !recipients.length) return false;

    const target = inThread ? conversation : recipientKey(recipients);
    setDraft(message.text, target);
    setReplyTo(message.replyTo, target);
    if (!showingMemory) {
      setSelectedRecipientIds(recipients);
      setResetRecipientsAfterSend(Boolean(message.isPrivate));
    }
    return true;
  }

  async function sendFiles(files: File[]) {
    if (disabled || showingMemory || recipientUnavailable || files.length === 0) {
      return;
    }

    setOpen(true);
    setUnreadCount(0);
    for (const file of files.slice(0, 5)) {
      await onSendAttachment(
        file,
        selectedRecipients.map((participant) => participant.id),
      );
    }
    if (resetRecipientsAfterSend) {
      setSelectedRecipientIds([]);
      setResetRecipientsAfterSend(false);
    }
  }

  function toggleRecipient(participantId: string) {
    setResetRecipientsAfterSend(false);
    setSelectedRecipientIds((current) =>
      current.includes(participantId)
        ? current.filter((id) => id !== participantId)
        : [...current, participantId],
    );
  }

  function replyToMessage(message: ChatMessage) {
    const fallbackText =
      message.attachments?.map((attachment) => attachment.name).join(", ") ||
      tr("Attachment", "Вложение");

    const quote = {
      messageId: message.id,
      senderName: message.senderName,
      text: (message.text || fallbackText).slice(0, 320),
    };
    if (inThread) {
      setReplyTo(quote);
    } else if (message.isPrivate) {
      const localParticipantId = participants.find(
        (participant) => participant.isLocal,
      )?.id;
      const privateRecipientIds = new Set(message.recipientIds ?? []);

      privateRecipientIds.add(message.senderId);
      if (localParticipantId) {
        privateRecipientIds.delete(localParticipantId);
      }
      for (const recipientName of message.recipientNames ?? []) {
        const participant = remoteParticipants.find(
          (candidate) => candidate.displayName === recipientName,
        );

        if (participant) {
          privateRecipientIds.add(participant.id);
        }
      }
      const recipients = [...privateRecipientIds];
      setSelectedRecipientIds(recipients);
      setReplyTo(quote, recipientKey(recipients));
      setResetRecipientsAfterSend(true);
    } else {
      setSelectedRecipientIds([]);
      setReplyTo(quote, "live");
      setResetRecipientsAfterSend(false);
    }
    setRecipientMenuOpen(false);
    setActiveMessageId(null);
    queueMicrotask(() => textareaRef.current?.focus());
  }

  function goToOriginalMessage(messageId: string) {
    const target = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-chat-message]") ??
        [],
    ).find((element) => element.dataset.chatMessage === messageId);

    if (!target) {
      return;
    }

    target.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId(null);
      highlightTimerRef.current = null;
    }, 2100);
  }

  function sendOnlyTo(message: ChatMessage) {
    if (
      message.isLocal ||
      !remoteParticipants.some(
        (participant) => participant.id === message.senderId,
      )
    ) {
      return;
    }

    setSelectedRecipientIds([message.senderId]);
    setResetRecipientsAfterSend(true);
    setRecipientMenuOpen(false);
    setReplyTo(undefined, recipientKey([message.senderId]));
    setActiveMessageId(null);
    queueMicrotask(() => textareaRef.current?.focus());
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);

    event.target.value = "";
    void sendFiles(files);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragActive(false);
    void sendFiles(Array.from(event.dataTransfer.files));
  }

  function pasteImage(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (showingMemory || disabled || busy) return;
    const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith("image/")) ??
      Array.from(event.clipboardData.items).find(item => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
    if (!image) return;
    event.preventDefault();
    if (image.size > MAX_CHAT_ATTACHMENT_SIZE) {
      setComposerError(tr("Attachments must not exceed 2 MB.", "Вложение должно быть не больше 2 МБ."));
      return;
    }
    setComposerError("");
    setPendingImage(image);
  }

  return (
    <>
      <aside
        data-room-chat="true" data-open={open}
        className={`${styles.root} ${open ? styles.open : styles.closed} ${
          dragActive ? styles.dragActive : ""
        }`}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled && !showingMemory) {
            setDragActive(true);
          }
        }}
        onDragLeave={(event) => {
          if (
            !event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            setDragActive(false);
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
      <button
        aria-label={
          unreadCount > 0
            ? `${tr("Expand chat", "Развернуть чат")}: ${unreadCount} ${tr(
                "unread",
                "непрочитанных",
              )}`
            : tr("Expand chat", "Развернуть чат")
        }
        className={`${styles.tab} ${
          unreadCount > 0 ? styles.tabUnread : ""
        }`}
        onClick={() => {
          setOpen(true);
          if (!showingMemory) setUnreadCount(0);
        }}
        type="button"
      >
        <MessageCircle size={17} />
      </button>

      <div aria-hidden={!open} className={styles.panel}>
        <header>
          <div>
            <MessageCircle size={16} />
            <strong>{tr("Chat", "Чат")}</strong>
          </div>
          <button
            aria-label={tr("Collapse chat", "Свернуть чат")}
            onClick={() => setOpen(false)}
            type="button"
          >
            <ChevronRight size={17} />
          </button>
        </header>

        {memoryAvailable && <nav className={styles.chatViews} aria-label={tr("Chat views", "Виды чата")}>
          <button type="button" aria-pressed={!showingMemory} onClick={() => {
            setMemorySelected(false); setUnreadCount(0); setComposerError("");
          }}>{tr("Meeting", "Встреча")}{unreadCount > 0 && <small>{unreadCount}</small>}</button>
          <button type="button" aria-pressed={showingMemory} onClick={() => {
            setMemorySelected(true); setRecipientMenuOpen(false); setComposerError("");
          }}>{tr("Memory", "Память")}</button>
        </nav>}

        {showingMemory && !inThread ? (
          <ChatMemoryNavigation memory={memory} canManage={Boolean(memoryAccess?.owner)} initialInvite={initialInvite} onInviteAccepted={() => setInitialInvite("")} onThread={id => {
            setSelectedThread(id); setActiveMessageId(null); setComposerError("");
          }} />
        ) : <>
        {inThread && <div className={styles.memoryThreadHeader}>
          <button type="button" aria-label={tr("Back to threads", "Назад к тредам")} onClick={() => {
            setSelectedThread(null); setActiveMessageId(null); setComposerError("");
          }}><ArrowLeft size={15} /></button>
          <div><strong>{memory.thread?.title}</strong><small>{tr("Saved in", "Сохраняется в")} {memory.data?.archive?.title}</small></div>
          {memory.history.more && <button className={styles.olderMessages} type="button" disabled={busy} onClick={() => {
            setBusy(true);
            void memory.loadOlder().catch(() => setComposerError(tr("Could not load messages.", "Не удалось загрузить сообщения."))).finally(() => setBusy(false));
          }}>{tr("Load older", "Загрузить ещё")}</button>}
        </div>}

        <div
          className={styles.messages}
          data-chat-messages
          onScroll={({ currentTarget: list }) => onScroll(list)}
          ref={listRef}
        >
          {messages.length === 0 ? (
            <div className={styles.empty}>
              <MessageCircle size={20} />
              <strong>
                {tr(
                  "The conversation starts here",
                  "Здесь начнётся разговор",
                )}
              </strong>
              <span>
                {inThread ? tr("Messages are saved in this thread.", "Сообщения сохраняются в этом треде.") : tr(
                  "Messages and attachments disappear when the meeting closes.",
                  "Сообщения и вложения живут только до закрытия встречи.",
                )}
              </span>
            </div>
          ) : (
            messages.map((message) => (
              <Fragment key={message.id}>
              {firstUnread === message.id && <div className={styles.unreadMarker}>{tr("New messages", "Новые сообщения")}</div>}
              <article
                className={[
                  message.isLocal ? styles.localMessage : "",
                  highlightedMessageId === message.id
                    ? styles.messageHighlighted
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-chat-message={message.id}
                data-chat-highlighted={
                  highlightedMessageId === message.id ? "true" : undefined
                }
                onClick={(event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest("button, a")
                  ) {
                    return;
                  }
                  setActiveMessageId((current) =>
                    current === message.id ? null : message.id,
                  );
                }}
              >
                <div className={styles.messageAvatar}>
                  {message.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img alt="" src={message.avatarUrl} />
                  ) : (
                    initials(message.senderName)
                  )}
                </div>
                <div>
                  <header>
                    <strong
                      className={
                        message.isPrivate ? styles.privateSender : ""
                      }
                    >
                      {message.senderName}
                      {message.isBot && <small> · {tr("bot", "бот")}</small>}
                      {message.isPrivate && (
                        <LockKeyhole aria-hidden="true" size={9} />
                      )}
                    </strong>
                    <time>
                      {new Date(message.timestamp).toLocaleTimeString(
                        locale === "ru" ? "ru-RU" : "en-US",
                        {
                          hour: "2-digit",
                          hour12: false,
                          minute: "2-digit",
                        },
                      )}
                    </time>
                  </header>
                  {message.replyTo && (
                    <button
                      aria-label={tr(
                        "Go to the original message",
                        "Перейти к исходному сообщению",
                      )}
                      className={styles.replyQuote}
                      onClick={() =>
                        goToOriginalMessage(message.replyTo!.messageId)
                      }
                      type="button"
                    >
                      <strong>{message.replyTo.senderName}</strong>
                      <span>{message.replyTo.text}</span>
                    </button>
                  )}
                  {message.text && <p>{message.text}</p>}
                  {message.attachments?.map((attachment) => (
                    <Attachment
                      attachment={attachment}
                      key={attachment.id}
                      onPreview={setPreviewAttachment}
                    />
                  ))}
                  {activeMessageId === message.id && (
                    <div
                      aria-label={tr("Message actions", "Действия с сообщением")}
                      className={styles.messageActions}
                      onClick={(event) => event.stopPropagation()}
                      role="group"
                    >
                      <button
                        onClick={() => replyToMessage(message)}
                        type="button"
                      >
                        {tr("Reply", "Ответить")}
                      </button>
                      {!showingMemory && !message.isLocal &&
                        remoteParticipants.some(
                          (participant) =>
                            participant.id === message.senderId,
                        ) && (
                          <button
                            onClick={() => sendOnlyTo(message)}
                            type="button"
                          >
                            {tr("Only to", "Только ему")}
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </article>
              </Fragment>
            ))
          )}
        </div>

        {!following && <button className={styles.jumpLatest} type="button" onClick={jumpToLatest}>
          <ArrowDown size={14} /> {tr("Jump to latest", "К новым")}{unread > 0 && <small>{unread}</small>}
        </button>}

        <form className={styles.compose} onSubmit={event => void submit(event)}>
          {replyTo && (
            <div className={styles.replyContext}>
              <div>
                <strong>
                  {tr("Reply to", "Ответ для")} {replyTo.senderName}
                </strong>
                <span>{replyTo.text}</span>
              </div>
              <button
                aria-label={tr("Cancel reply", "Отменить ответ")}
                onClick={() => setReplyTo(undefined)}
                type="button"
              >
                <X size={12} />
              </button>
            </div>
          )}
          {!showingMemory && <div className={styles.recipientPicker} ref={recipientPickerRef}>
            <button
              aria-expanded={recipientMenuOpen}
              aria-label={tr(
                "Select message recipients",
                "Выбрать получателей сообщения",
              )}
              className={
                selectedRecipients.length > 0 ? styles.privateRecipient : ""
              }
              disabled={disabled || remoteParticipants.length === 0}
              onClick={() => setRecipientMenuOpen((current) => !current)}
              type="button"
            >
              {selectedRecipients.length > 0 ? (
                <LockKeyhole size={11} />
              ) : (
                <Users size={11} />
              )}
              <span>
                {recipientUnavailable
                  ? tr("Recipient left", "Получатель вышел")
                  : selectedRecipients.length === 0
                  ? tr("Everyone", "Всем")
                  : `${tr("Private", "Лично")}: ${
                      selectedRecipients.length === 1
                        ? selectedRecipients[0].displayName
                        : `${selectedRecipients.length} ${tr(
                            "people",
                            "участникам",
                          )}`
                    }`}
              </span>
              <ChevronDown size={11} />
            </button>

            {recipientMenuOpen && (
              <section
                aria-label={tr(
                  "Message recipients",
                  "Получатели сообщения",
                )}
                className={styles.recipientMenu}
              >
                <header>
                  <strong>{tr("Send to", "Кому отправить")}</strong>
                  <span>
                    {tr(
                      "You can select more than one",
                      "Можно выбрать несколько",
                    )}
                  </span>
                </header>
                <button
                  className={
                    selectedRecipientIds.length === 0
                      ? styles.recipientSelected
                      : ""
                  }
                  onClick={() => {
                    setSelectedRecipientIds([]);
                    setResetRecipientsAfterSend(false);
                  }}
                  type="button"
                >
                  <Users size={13} />
                  <span>{tr("Everyone", "Всем участникам")}</span>
                  {selectedRecipientIds.length === 0 && <Check size={12} />}
                </button>
                {remoteParticipants.map((participant) => {
                  const selected = selectedRecipientIds.includes(
                    participant.id,
                  );

                  return (
                    <button
                      className={selected ? styles.recipientSelected : ""}
                      key={participant.id}
                      onClick={() => toggleRecipient(participant.id)}
                      type="button"
                    >
                      <span className={styles.recipientAvatar}>
                        {initials(participant.displayName)}
                      </span>
                      <span>{participant.displayName}</span>
                      {selected && <Check size={12} />}
                    </button>
                  );
                })}
              </section>
            )}
          </div>}

          {!showingMemory && pendingImage && <div className={styles.clipboardPreview}>
            <ClipboardPreview file={pendingImage} />
            <span>{pendingImage.name || tr("Pasted image", "Изображение из буфера")}</span>
            <button type="button" disabled={busy} aria-label={tr("Remove pasted image", "Убрать вставленное изображение")} onClick={() => setPendingImage(undefined)}><X size={14} /></button>
          </div>}
          {composerError && <div className={styles.chatError} role="alert">{composerError}</div>}

          <div className={`${styles.composer} ${showingMemory ? styles.memoryComposer : ""}`}>
            {!showingMemory && <button
              aria-label={tr("Add attachment", "Добавить вложение")}
              className={styles.attachButton}
              disabled={
                disabled || recipientUnavailable || isSendingAttachment || busy
              }
              onClick={() => fileInputRef.current?.click()}
              title={tr("Up to 2 MB per file", "До 2 МБ на файл")}
              type="button"
            >
              {isSendingAttachment ? (
                <LoaderCircle className={styles.spinner} size={16} />
              ) : (
                <Paperclip size={16} />
              )}
            </button>}
            <textarea
              aria-label={tr("Chat message", "Сообщение в чат")}
              disabled={disabled || busy}
              maxLength={4000}
              onChange={(event) => setDraft(event.target.value)}
              onPaste={pasteImage}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "ArrowUp" && !pendingImage && !event.currentTarget.value &&
                    !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey &&
                    recallLastMessage()) {
                  event.preventDefault();
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={
                disabled
                  ? tr("Join to write", "Войдите, чтобы писать")
                  : tr("Message…", "Сообщение…")
              }
              rows={1}
              ref={textareaRef}
              value={draft}
            />
            <button
              aria-label={tr("Send message", "Отправить сообщение")}
              className={styles.sendButton}
              disabled={disabled || busy || (!showingMemory && recipientUnavailable) || (!draft.trim() && (showingMemory || !pendingImage))}
              type="submit"
            >
              <Send size={16} />
            </button>
          </div>
        </form>
        </>}

        <input
          className={styles.fileInput}
          multiple
          onChange={chooseFiles}
          ref={fileInputRef}
          type="file"
        />

        {dragActive && (
          <div className={styles.dropzone}>
            <Paperclip size={23} />
            <strong>{tr("Drop files here", "Отпустите файлы")}</strong>
            <span>{tr("Up to 2 MB per file", "До 2 МБ на файл")}</span>
          </div>
        )}
      </div>

      </aside>

      {previewAttachment && (
        <div
          aria-label={tr("Image preview", "Просмотр изображения")}
          className={styles.imageViewer}
          onClick={() => setPreviewAttachment(null)}
          role="dialog"
        >
          <button
            aria-label={tr("Close image", "Закрыть изображение")}
            onClick={() => setPreviewAttachment(null)}
            type="button"
          >
            <X size={19} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={previewAttachment.name}
            onClick={(event) => event.stopPropagation()}
            src={previewAttachment.dataUrl}
          />
        </div>
      )}
    </>
  );
}
