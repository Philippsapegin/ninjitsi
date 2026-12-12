"use client";

import { createContext, useLayoutEffect, useMemo, useRef, type PointerEvent, type ReactNode } from "react";
import type { TileProjection } from "@/hooks/useTileMovement";
import type { ParallaxSettings } from "@/lib/roomParallax";
import styles from "./ParallaxScene.module.css";

export const TileProjectionContext = createContext<TileProjection | undefined>(undefined);

function fromScreen(x: number, y: number, distance: number, pitch: number, yaw: number) {
  const matrix = new DOMMatrix().rotateAxisAngleSelf(1, 0, 0, pitch).rotateAxisAngleSelf(0, 1, 0, yaw);
  // Solve the two perspective equations on the original z = 0 plane.
  const xx = matrix.m11 + x * matrix.m13 / distance;
  const xy = matrix.m21 + x * matrix.m23 / distance;
  const yx = matrix.m12 + y * matrix.m13 / distance;
  const yy = matrix.m22 + y * matrix.m23 / distance;
  const determinant = xx * yy - xy * yx;
  return { x: (x * yy - y * xy) / determinant, y: (y * xx - x * yx) / determinant };
}

export function ParallaxScene({ settings, children }: {
  settings?: ParallaxSettings;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const view = useRef({ pitch: 0, yaw: 0, distance: 1, held: false });

  useLayoutEffect(() => {
    const viewport = frame.current;
    const scene = world.current;
    if (!settings || !viewport || !scene) return;

    const pose = view.current;
    const { idle, pointer: sensitivity } = settings;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fit = () => {
      const length = Math.max(1, viewport.clientWidth, viewport.clientHeight);
      pose.distance = length * settings.perspective;
      viewport.style.setProperty("--parallax-unit", `${length}px`);
      viewport.style.setProperty("--parallax-perspective", `${pose.distance}px`);
    };
    const resize = new ResizeObserver(fit);
    resize.observe(viewport);
    fit();

    let animation = 0;
    let elapsed = 0;
    let previous = performance.now();
    const yawPhase = idle.yawPhaseDegrees * Math.PI / 180;
    const tick = (now: number) => {
      const delta = Math.min(now - previous, 50);
      previous = now;
      if (!pose.held) {
        elapsed += delta;
        const phase = elapsed / (idle.periodSeconds * 1000) * Math.PI * 2;
        const easing = 1 - Math.exp(-delta / 150);
        const pitch = -pointer.current.y * sensitivity.pitch + Math.sin(phase) * idle.pitch;
        const yaw = pointer.current.x * sensitivity.yaw + Math.sin(phase + yawPhase) * idle.yaw;
        pose.pitch += (pitch - pose.pitch) * easing;
        pose.yaw += (yaw - pose.yaw) * easing;
        scene.style.transform = `rotateX(${pose.pitch}deg) rotateY(${pose.yaw}deg)`;
      }
      animation = requestAnimationFrame(tick);
    };
    const applyMotionPreference = () => {
      cancelAnimationFrame(animation);
      if (reducedMotion.matches) {
        pose.pitch = 0;
        pose.yaw = 0;
        scene.style.transform = "";
      } else {
        previous = performance.now();
        animation = requestAnimationFrame(tick);
      }
    };
    reducedMotion.addEventListener("change", applyMotionPreference);
    applyMotionPreference();
    return () => {
      cancelAnimationFrame(animation);
      reducedMotion.removeEventListener("change", applyMotionPreference);
      resize.disconnect();
      scene.style.transform = "";
      pose.pitch = 0;
      pose.yaw = 0;
      pose.held = false;
      pointer.current = { x: 0, y: 0 };
    };
  }, [settings]);

  function follow(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || event.buttons !== 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    pointer.current = {
      x: (event.clientX - bounds.left) * 2 / bounds.width - 1,
      y: (event.clientY - bounds.top) * 2 / bounds.height - 1,
    };
  }

  const projection = useMemo<TileProjection>(() => ({
    point(clientX, clientY) {
      const bounds = frame.current?.getBoundingClientRect();
      if (!bounds) return { x: clientX, y: clientY };
      const { distance, pitch, yaw } = view.current;
      const centerX = bounds.width / 2;
      const centerY = bounds.height / 2;
      const point = fromScreen(clientX - bounds.left - centerX, clientY - bounds.top - centerY, distance, pitch, yaw);
      return { x: point.x + centerX, y: point.y + centerY };
    },
    hold(held) { view.current.held = held; },
  }), []);

  return (
    <div
      className={settings ? `${styles.frame} ${styles.active}` : styles.frame}
      data-parallax-active={settings ? "true" : undefined}
      onPointerLeave={settings ? () => { pointer.current = { x: 0, y: 0 }; } : undefined}
      onPointerMove={settings ? follow : undefined}
      ref={frame}
    >
      <div className={styles.camera}>
        <div className={styles.world} data-parallax-world ref={world}>
          {settings?.layers.map(layer => (
            <div
              aria-hidden="true"
              className={styles.layer}
              data-parallax-back={layer.z < 0 ? "" : undefined}
              data-parallax-layer={layer.z}
              key={`${layer.z}:${layer.image}`}
              style={{ transform: `translate3d(${layer.x * 100}%, ${layer.y * 100}%, calc(var(--parallax-unit) * ${layer.z}))` }}
            >
              {/* Arbitrary transparent images provided by the scene settings. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" className={styles.image} decoding="async" draggable={false} src={layer.image} />
            </div>
          ))}
          <TileProjectionContext.Provider value={settings ? projection : undefined}>
            {children}
          </TileProjectionContext.Provider>
        </div>
      </div>
    </div>
  );
}
