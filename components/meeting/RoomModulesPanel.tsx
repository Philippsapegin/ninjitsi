"use client";

import { GripHorizontal, Layers, Move, Network, Radio } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import { useI18n } from "@/lib/i18n";
import type { ModuleName, RoomModulesState } from "@/lib/roomModules";
import styles from "./RoomModulesPanel.module.css";

const controls = [
  { id: "soundscape", Icon: Radio, label: "Soundscape", ru: "Саундскейп" },
  { id: "layout", Icon: Move, label: "Move tiles", ru: "Перемещение плашек" },
  { id: "subrooms", Icon: Network, label: "Subrooms", ru: "Псевдокомнаты" },
] as const;

export function RoomModulesPanel({ state, toggle, parallaxEnabled, onParallaxToggle }: {
  state: RoomModulesState | null;
  toggle: (module: ModuleName) => void;
  parallaxEnabled: boolean;
  onParallaxToggle: () => void;
}) {
  const { tr } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const sound = state?.sources.main?.status ?? "off";

  function move(event: PointerEvent<HTMLSpanElement>) {
    const active = drag.current;
    const rect = panel.current?.getBoundingClientRect();
    if (active?.pointer !== event.pointerId || !rect) return;
    setPosition({
      left: Math.max(4, Math.min(window.innerWidth - rect.width - 4, event.clientX - active.x)),
      top: Math.max(4, Math.min(window.innerHeight - rect.height - 4, event.clientY - active.y)),
    });
  }

  return (
    <div aria-label={tr("Room modules", "Модули комнаты")} className={styles.panel} ref={panel} role="group"
      style={position ? { ...position, right: "auto", bottom: "auto" } : undefined}>
      <span className={styles.grip} title={tr("Drag module panel", "Перетащить панель модулей")}
        onPointerDown={event => {
          const rect = panel.current?.getBoundingClientRect();
          if (event.button !== 0 || !rect) return;
          drag.current = { pointer: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }}>
        <GripHorizontal size={13} aria-hidden="true" />
      </span>
      <div className={styles.controls}>
        {state && controls.map(({ id, Icon, label, ru }) => {
          const status = id === "soundscape" && state.enabled.soundscape ? sound : state.enabled[id] ? "connected" : "off";
          const description = status === "connected" ? tr("Connected", "Подключено") : status === "connecting"
            ? tr("Connecting", "Подключаем") : status === "unavailable" ? tr("Unavailable", "Недоступно") : tr("Off", "Выключено");
          return <div key={id} className={styles.control}>
            <button type="button" aria-label={tr(label, ru)} aria-pressed={state.enabled[id]}
              title={id === "subrooms" ? `${tr(label, ru)} · /subroom help` : tr(label, ru)}
              onClick={() => toggle(id)}><Icon size={16} aria-hidden="true" /></button>
            <span className={styles.indicator} data-module-status={status} role="status" aria-label={description} title={description} />
          </div>;
        })}
        <div className={styles.control}>
          <button
            aria-label={tr("Parallax", "Параллакс")}
            aria-pressed={parallaxEnabled}
            onClick={onParallaxToggle}
            title={tr("Parallax · only for you", "Параллакс · только у вас")}
            type="button"
          >
            <Layers size={16} aria-hidden="true" />
          </button>
          <span aria-hidden="true" className={styles.indicator} data-module-status={parallaxEnabled ? "connected" : "off"} />
        </div>
      </div>
    </div>
  );
}
