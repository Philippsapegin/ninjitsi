"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_PTT_BINDING,
  readPushToTalkBinding,
  readPushToTalkPreference,
  savePushToTalkBinding,
  type PushToTalkBinding,
} from "@/lib/jitsi/mediaPreferences";
import { playNinjitsiSound, preloadPushToTalkSounds } from "@/lib/sounds";

export type PushToTalkInput = "shortcut" | "pointer" | "enter";

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const CLICKABLE = 'a, button, label, summary, [role="button"], [role="switch"], [role="menuitem"]';
const MOUSE_BUTTON_MASKS = [1, 4, 2, 8, 16];

const keyCode = (event: KeyboardEvent) =>
  event.code && event.code !== "Unidentified" ? event.code : event.key === " " ? "Space" : event.key;

function consume(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}

export function usePushToTalk(
  setMuted: (muted: boolean, pushToTalk: boolean) => Promise<void>,
  active: boolean,
  muted: boolean,
) {
  const [enabled, setEnabled] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [binding, setBinding] = useState<PushToTalkBinding>(DEFAULT_PTT_BINDING);
  const [capturing, setCapturing] = useState(false);
  const enabledRef = useRef(false);
  const bindingRef = useRef(binding);
  const capturingRef = useRef(false);
  const wasTalking = useRef(false);
  const held = useRef(new Set<PushToTalkInput>());
  const setterRef = useRef(setMuted);
  useEffect(() => { setterRef.current = setMuted; }, [setMuted]);

  const change = useCallback((value: boolean) => {
    enabledRef.current = value;
    held.current.clear();
    setEnabled(value);
    setPressed(false);
    try { localStorage.setItem("ninjitsi.pushToTalk", String(value)); } catch { /* Optional. */ }
    // Disabling PTT leaves the mic muted; an explicit click can open it.
    void setterRef.current(true, value);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      const saved = readPushToTalkBinding();
      bindingRef.current = saved;
      setBinding(saved);
      if (readPushToTalkPreference()) change(true);
    });
    preloadPushToTalkSounds();
  }, [change]);

  useEffect(() => {
    const talking = active && enabled && pressed && !muted;
    if (talking !== wasTalking.current) {
      wasTalking.current = talking;
      playNinjitsiSound(talking ? "pttOn" : "pttOff");
    }
  }, [active, enabled, muted, pressed]);

  const press = useCallback((input: PushToTalkInput) => {
    if (!enabledRef.current || !active || capturingRef.current || held.current.has(input)) return;
    held.current.add(input);
    if (held.current.size !== 1) return;
    setPressed(true);
    void setterRef.current(false, true);
  }, [active]);
  const release = useCallback((input?: PushToTalkInput) => {
    if (input ? !held.current.delete(input) || held.current.size > 0 : held.current.size === 0) return;
    held.current.clear();
    setPressed(false);
    void setterRef.current(true, true);
  }, []);

  const startCapture = useCallback(() => {
    release();
    capturingRef.current = true;
    setCapturing(true);
  }, [release]);

  const cancelCapture = useCallback(() => {
    capturingRef.current = false;
    setCapturing(false);
  }, []);

  useEffect(() => {
    const claimedButtons = new Set<number>();
    const save = (next: PushToTalkBinding) => {
      bindingRef.current = next;
      setBinding(next);
      savePushToTalkBinding(next);
      cancelCapture();
    };
    const keyDown = (event: KeyboardEvent) => {
      const code = keyCode(event);
      if (capturingRef.current) {
        consume(event);
        if (code === "Escape" || event.key === "Escape") cancelCapture();
        else if (!event.repeat && !event.isComposing && code && code !== "Unidentified") {
          const label = code === "Space" ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : code;
          save({ kind: "key", code, label });
        }
        return;
      }
      const shortcut = bindingRef.current;
      const target = event.target instanceof Element ? event.target : null;
      const activatingRecorder = (code === "Space" || code === "Enter") && target?.closest('[data-ptt-binding]');
      if (!active || !enabledRef.current || shortcut.kind !== "key" || code !== shortcut.code ||
          event.isComposing || (event.altKey && !code.startsWith("Alt")) ||
          (event.ctrlKey && !code.startsWith("Control")) || (event.metaKey && !code.startsWith("Meta")) ||
          target?.closest(EDITABLE) || activatingRecorder) return;
      consume(event);
      if (!event.repeat) press("shortcut");
    };
    const keyUp = (event: KeyboardEvent) => {
      const shortcut = bindingRef.current;
      if (shortcut.kind === "key" && keyCode(event) === shortcut.code && held.current.has("shortcut")) {
        consume(event);
        release("shortcut");
      }
    };
    const mouseDown = (event: MouseEvent) => {
      const { button } = event;
      claimedButtons.delete(button);
      if (capturingRef.current && button >= 0 && button < MOUSE_BUTTON_MASKS.length) {
        consume(event);
        claimedButtons.add(button);
        save({ kind: "mouse", button });
        return;
      }
      const shortcut = bindingRef.current;
      if (!active || !enabledRef.current || shortcut.kind !== "mouse" || shortcut.button !== button) return;
      // LMB remains available for operating controls, including the microphone button.
      if (button === 0 && event.target instanceof Element && event.target.closest(`${EDITABLE}, ${CLICKABLE}`)) return;
      consume(event);
      claimedButtons.add(button);
      press("shortcut");
    };
    const mouseUp = (event: MouseEvent) => {
      if (claimedButtons.has(event.button)) consume(event);
      const shortcut = bindingRef.current;
      if (shortcut.kind === "mouse" && shortcut.button === event.button) release("shortcut");
    };
    const mouseMove = (event: MouseEvent) => {
      if (!held.current.has("shortcut")) return;
      const shortcut = bindingRef.current;
      if (shortcut.kind === "mouse" && !(event.buttons & MOUSE_BUTTON_MASKS[shortcut.button])) release("shortcut");
    };
    const suppressClick = (event: MouseEvent) => {
      if (event.detail > 0 && claimedButtons.has(event.button)) consume(event);
    };
    const contextMenu = (event: MouseEvent) => {
      if (event.button === 2 && claimedButtons.has(2)) consume(event);
    };
    const blur = () => { release(); cancelCapture(); };
    const hidden = () => { if (document.visibilityState !== "visible") blur(); };
    const inputs = {
      keydown: keyDown, keyup: keyUp, mousedown: mouseDown, mouseup: mouseUp, mousemove: mouseMove,
      click: suppressClick, auxclick: suppressClick, contextmenu: contextMenu,
    };
    for (const [type, handler] of Object.entries(inputs)) window.addEventListener(type, handler as EventListener, true);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      for (const [type, handler] of Object.entries(inputs)) window.removeEventListener(type, handler as EventListener, true);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
      release();
    };
  }, [active, cancelCapture, press, release]);

  return { enabled, pressed, change, press, release, binding, capturing, startCapture, cancelCapture };
}
