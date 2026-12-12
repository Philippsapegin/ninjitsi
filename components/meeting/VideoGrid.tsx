"use client";

import { useContext, useRef } from "react";
import type { ParticipantView } from "@/lib/jitsi/types";
import { useOptimalGrid } from "@/hooks/useOptimalGrid";
import { useI18n } from "@/lib/i18n";
import type { LayoutMode, Position } from "@/lib/roomModules";
import type { ParallaxSettings } from "@/lib/roomParallax";
import { ParallaxScene, TileProjectionContext } from "./ParallaxScene";
import { VideoTile } from "./VideoTile";
import styles from "./VideoGrid.module.css";

interface VideoGridProps {
  focusedParticipantId: string | null;
  onParticipantClick: (participantId: string | null) => void;
  onParticipantVolumeChange: (
    participantId: string,
    volume: number,
  ) => void;
  participantVolumes: Record<string, number>;
  participants: ParticipantView[];
  layout?: Record<LayoutMode, Record<number, Position>>;
  onMoveTile?: (mode: LayoutMode, slot: number, position: Position) => void;
  parallax?: ParallaxSettings;
}

export function VideoGrid({ parallax, ...props }: VideoGridProps) {
  return (
    <ParallaxScene settings={parallax}>
      <VideoLayout {...props} />
    </ParallaxScene>
  );
}

function VideoLayout({
  focusedParticipantId,
  onParticipantClick,
  onParticipantVolumeChange,
  participantVolumes,
  participants,
  layout,
  onMoveTile,
}: Omit<VideoGridProps, "parallax">) {
  const { tr } = useI18n();
  const projection = useContext(TileProjectionContext);
  const containerRef = useRef<HTMLDivElement>(null);
  const { columns, gap, tileHeight, tileWidth } = useOptimalGrid(
    containerRef,
    participants.length,
  );
  const rows = Math.ceil(participants.length / columns);
  const gridWidth = columns * tileWidth + (columns - 1) * gap;
  const gridHeight = rows * tileHeight + (rows - 1) * gap;
  const focusedParticipant = participants.find(
    (participant) => participant.id === focusedParticipantId,
  );
  const mode = focusedParticipant ? "stage" : "grid";
  const movement = (slot: number) => layout && onMoveTile ? {
    position: layout[mode][slot], projection, commit: (position: Position) => onMoveTile(mode, slot, position),
  } : undefined;

  if (focusedParticipant) {
    const otherParticipants = participants.filter(
      (participant) => participant.id !== focusedParticipant.id,
    );

    return (
      <div className={`${styles.viewport} ${styles.sceneViewport}`} ref={containerRef} data-tile-surface>
        <div className={styles.scene}>
          <div className={styles.sceneMain}>
            <VideoTile
              activationLabel={`${tr("Return to the grid from", "Вернуть сетку из сцены")} ${focusedParticipant.displayName}`}
              onActivate={() => onParticipantClick(null)}
              onStage
              movement={movement(0)}
              onVolumeChange={(volume) =>
                onParticipantVolumeChange(
                  focusedParticipant.id,
                  volume,
                )
              }
              participant={focusedParticipant}
              volume={participantVolumes[focusedParticipant.id] ?? 1}
            />
          </div>

          {otherParticipants.length > 0 && (
            <div
              className={styles.sceneStrip}
              style={{
                gridTemplateColumns: `repeat(${otherParticipants.length}, minmax(0, 1fr))`,
                maxWidth: `${otherParticipants.length * 220 + (otherParticipants.length - 1) * 9}px`,
              }}
            >
              {otherParticipants.map((participant, index) => (
                <div
                  className={styles.sceneCell}
                  key={participant.id}
                >
                  <VideoTile
                    activationLabel={`${tr("Show on stage", "Показать на сцене")} ${participant.displayName}`}
                    onActivate={() => onParticipantClick(participant.id)}
                    onVolumeChange={(volume) =>
                      onParticipantVolumeChange(participant.id, volume)
                    }
                    participant={participant}
                    movement={movement(index + 1)}
                    volume={participantVolumes[participant.id] ?? 1}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.viewport} ref={containerRef} data-tile-surface>
      <div
        className={styles.grid}
        style={{
          gap,
          height: gridHeight,
          width: gridWidth,
        }}
      >
        {participants.map((participant, slot) => (
          <div
            className={styles.cell}
            key={participant.id}
            style={{ height: tileHeight, width: tileWidth }}
          >
            <VideoTile
              activationLabel={`${tr("Show on stage", "Показать на сцене")} ${participant.displayName}`}
              onActivate={() => onParticipantClick(participant.id)}
              onVolumeChange={(volume) =>
                onParticipantVolumeChange(participant.id, volume)
              }
              participant={participant}
              movement={movement(slot)}
              volume={participantVolumes[participant.id] ?? 1}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
