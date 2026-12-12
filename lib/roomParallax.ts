export interface ParallaxLayer {
  image: string;
  /** Offsets in fractions of the scene's width and height. */
  x: number;
  y: number;
  /** Depth in fractions of the scene's longest edge. Video is at zero. */
  z: number;
}

export interface ParallaxSettings {
  layers: readonly ParallaxLayer[];
  /** Camera distance in fractions of the scene's longest edge. */
  perspective: number;
  pointer: { pitch: number; yaw: number };
  idle: { pitch: number; yaw: number; periodSeconds: number; yawPhaseDegrees: number };
}

export const SAMPLE_PARALLAX: ParallaxSettings = {
  layers: [
    { image: "/parallax/stars.webp", x: 0, y: 0, z: -0.5 },
    { image: "/parallax/distant-ridge.webp", x: 0, y: 0, z: -0.29 },
    { image: "/parallax/near-ridge.webp", x: 0, y: 0, z: -0.13 },
    { image: "/parallax/motes.webp", x: 0, y: 0, z: 0.13 },
    { image: "/parallax/branches.webp", x: 0, y: 0, z: 0.27 },
  ],
  perspective: 1.55,
  pointer: { pitch: 3, yaw: 4 },
  idle: { pitch: 0.8, yaw: 1.2, periodSeconds: 30, yawPhaseDegrees: 60 },
};
