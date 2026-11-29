export const PROFILE_BACKGROUND_ASSET_PROPERTY = "ninjitsiProfileBackgroundAsset";

function waitForRetry(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

export class RoomProfileBackgrounds {
  private readonly lifetime = new AbortController();
  private readonly base: string;
  private readonly images = new Map<string, { controller: AbortController; url?: string }>();
  private upload?: Promise<string | undefined>;

  constructor(room: string, private readonly token: string, private readonly onImage: () => void) {
    this.base = "/api/rooms/" + encodeURIComponent(room) + "/profile-backgrounds";
  }

  private async request<T>(
    url: string,
    read: (response: Response) => Promise<T>,
    body?: Blob,
    signal = this.lifetime.signal,
  ) {
    for (let delay = 500; !signal.aborted; delay = Math.min(delay * 2, 15_000)) {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      const timer = setTimeout(abort, 30_000);
      signal.addEventListener("abort", abort, { once: true });
      try {
        const response = await fetch(url, {
          method: body ? "POST" : "GET",
          body,
          headers: { Authorization: "Bearer " + this.token },
          signal: attempt.signal,
        });
        if (response.ok) return await read(response);
        void response.body?.cancel().catch(() => {});
        if (response.status === 507 ||
            (response.status < 500 && response.status !== 408 && response.status !== 429)) return;
      } catch {
        // A timeout or brief outage should not leave the participant with a permanently missing image.
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
      await waitForRetry(delay, signal);
    }
  }

  async publish(dataUrl: string) {
    if (!this.upload) {
      const match = /^data:(image\/(?:png|jpeg|gif));base64,([a-z0-9+/=]+)$/i.exec(dataUrl);
      if (!match) return;
      const bytes = atob(match[2]);
      const buffer = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 1) buffer[i] = bytes.charCodeAt(i);
      this.upload = this.request(this.base, async (response) => {
        const { asset } = await response.json();
        return typeof asset === "string" && /^[a-f0-9]{64}$/.test(asset) ? asset : undefined;
      }, new Blob([buffer], { type: match[1].toLowerCase() }));
    }
    return this.upload;
  }

  get(asset: unknown, active: Set<string>) {
    if (typeof asset !== "string" || !/^[a-f0-9]{64}$/.test(asset)) return;
    active.add(asset);
    let image = this.images.get(asset);
    if (!image) {
      const pending = { controller: new AbortController(), url: undefined as string | undefined };
      image = pending;
      this.images.set(asset, pending);
      void this.request(this.base + "/" + asset, response => response.blob(), undefined, pending.controller.signal).then((blob) => {
        if (!blob || pending.controller.signal.aborted) return;
        pending.url = URL.createObjectURL(blob);
        this.onImage();
      });
    }
    return image.url;
  }

  retain(active: ReadonlySet<string>) {
    for (const [asset, image] of this.images) {
      if (active.has(asset)) continue;
      image.controller.abort();
      if (image.url) URL.revokeObjectURL(image.url);
      this.images.delete(asset);
    }
  }

  close() {
    this.lifetime.abort();
    this.retain(new Set());
  }
}
