"use client";

import { useCallback, useLayoutEffect, useRef, type PointerEvent } from "react";
import type { Position } from "@/lib/roomModules";

export interface TileMovement {
  position?: Position;
  commit: (position: Position) => void;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

function geometry(node: HTMLElement | null) {
  const surface = node?.closest<HTMLElement>("[data-tile-surface]");
  if (!node || !surface) return;
  const bounds = surface.getBoundingClientRect();
  return { node, surface, left: bounds.left - surface.scrollLeft, top: bounds.top - surface.scrollTop,
    width: Math.max(0, surface.clientWidth - node.offsetWidth),
    height: Math.max(0, surface.clientHeight - node.offsetHeight) };
}

function apply(node: HTMLElement | null, position?: Position) {
  if (!node) return;
  node.style.translate = "";
  if (!position) return;
  const area = geometry(node);
  if (!area) return;
  const initial = node.getBoundingClientRect();
  node.style.translate = `${area.left + position.x * area.width - initial.left}px ${area.top + position.y * area.height - initial.top}px`;
}

export function useTileMovement(movement?: TileMovement) {
  const tile = useRef<HTMLElement | null>(null);
  const bind = useCallback((node: HTMLElement | null) => { tile.current = node; }, []);
  const drag = useRef<{ x: number; y: number; position?: Position } | null>(null);
  const requested = useRef<Position | undefined>(undefined);

  useLayoutEffect(() => {
    if (!movement) {
      requested.current = undefined;
      if (tile.current) tile.current.style.translate = "";
      return;
    }
    if (movement?.position) requested.current = undefined;
    if (!drag.current) apply(tile.current, movement?.position ?? requested.current);
  });

  const enabled = Boolean(movement);
  const position = movement?.position;
  useLayoutEffect(() => {
    const area = geometry(tile.current);
    if (!enabled || !area) return;
    const observer = new ResizeObserver(() => apply(area.node, drag.current?.position ?? position ?? requested.current));
    observer.observe(area.node);
    observer.observe(area.surface);
    return () => { observer.disconnect(); area.node.style.translate = ""; };
  }, [enabled, position]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || !tile.current) return;
    event.preventDefault();
    const bounds = tile.current.getBoundingClientRect();
    drag.current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    tile.current.dataset.tileDragging = "true";
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current, area = geometry(tile.current);
    if (!active || !area || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    active.position = {
      x: area.width ? clamp((event.clientX - active.x - area.left) / area.width) : 0,
      y: area.height ? clamp((event.clientY - active.y - area.top) / area.height) : 0,
    };
    apply(area.node, active.position);
  }

  function finish(commit: boolean) {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (tile.current) delete tile.current.dataset.tileDragging;
    if (commit && active.position) {
      requested.current = active.position;
      movement?.commit(active.position);
    } else apply(tile.current, movement?.position);
  }

  return { bind, start, move, finish };
}
