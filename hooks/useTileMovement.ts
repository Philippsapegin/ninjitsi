"use client";

import { useCallback, useLayoutEffect, useRef, type PointerEvent } from "react";
import type { Position } from "@/lib/roomModules";

export interface TileMovement {
  position?: Position;
  commit: (position: Position) => void;
  projection?: TileProjection;
}

export interface TileProjection {
  point: (clientX: number, clientY: number) => Position;
  hold: (held: boolean) => void;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

function geometry(node: HTMLElement | null) {
  const surface = node?.closest<HTMLElement>("[data-tile-surface]");
  if (!node || !surface) return;
  // Layout offsets stay in the tile plane even when the browser projects it in 3D.
  let left = 0;
  let top = 0;
  for (let ancestor: HTMLElement | null = node; ancestor && ancestor !== surface; ) {
    left += ancestor.offsetLeft;
    top += ancestor.offsetTop;
    ancestor = ancestor.offsetParent as HTMLElement | null;
  }
  return { node, surface, left, top,
    width: Math.max(0, surface.clientWidth - node.offsetWidth),
    height: Math.max(0, surface.clientHeight - node.offsetHeight) };
}

function pointerInSurface(surface: HTMLElement, event: PointerEvent, projection?: TileProjection) {
  const point = projection?.point(event.clientX, event.clientY);
  if (point) return { x: point.x + surface.scrollLeft, y: point.y + surface.scrollTop };
  const bounds = surface.getBoundingClientRect();
  return { x: event.clientX - bounds.left + surface.scrollLeft, y: event.clientY - bounds.top + surface.scrollTop };
}

function apply(node: HTMLElement | null, position?: Position) {
  if (!node) return;
  node.style.translate = "";
  if (!position) return;
  const area = geometry(node);
  if (!area) return;
  node.style.translate = `${position.x * area.width - area.left}px ${position.y * area.height - area.top}px`;
}

export function useTileMovement(movement?: TileMovement) {
  const tile = useRef<HTMLElement | null>(null);
  const bind = useCallback((node: HTMLElement | null) => { tile.current = node; }, []);
  const drag = useRef<{ x: number; y: number; position?: Position; projection?: TileProjection } | null>(null);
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
  const projection = movement?.projection;
  useLayoutEffect(() => {
    const area = geometry(tile.current);
    if (!enabled || !area) return;
    const observer = new ResizeObserver(() => apply(area.node, drag.current?.position ?? position ?? requested.current));
    observer.observe(area.node);
    observer.observe(area.surface);
    return () => { observer.disconnect(); area.node.style.translate = ""; };
  }, [enabled, position]);

  useLayoutEffect(() => () => {
    if (drag.current?.projection) drag.current.projection.hold(false);
  }, [enabled, projection]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const area = geometry(tile.current);
    if (!area) return;
    event.preventDefault();
    const point = pointerInSurface(area.surface, event, projection);
    const startPosition = requested.current ?? position;
    drag.current = {
      x: point.x - (startPosition ? startPosition.x * area.width : area.left),
      y: point.y - (startPosition ? startPosition.y * area.height : area.top),
      projection,
    };
    projection?.hold(true);
    area.node.dataset.tileDragging = "true";
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current, area = geometry(tile.current);
    if (!active || !area || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const point = pointerInSurface(area.surface, event, projection);
    active.position = {
      x: area.width ? clamp((point.x - active.x) / area.width) : 0,
      y: area.height ? clamp((point.y - active.y) / area.height) : 0,
    };
    apply(area.node, active.position);
  }

  function finish(commit: boolean) {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    active.projection?.hold(false);
    if (tile.current) delete tile.current.dataset.tileDragging;
    if (commit && active.position) {
      requested.current = active.position;
      movement?.commit(active.position);
    } else apply(tile.current, movement?.position);
  }

  return { bind, start, move, finish };
}
