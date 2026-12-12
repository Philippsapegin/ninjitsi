import { backgroundDataBlob } from "../profileBackgroundImage";

export const PROFILE_BACKGROUND_ASSET_PROPERTY = "ninjitsiProfileBackgroundAsset";
export const PROFILE_BACKGROUND_STAGE_PROPERTY = "ninjitsiProfileBackgroundStageAsset";
const ASSET_ID = /^[a-f0-9]{64}$/;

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
  private readonly images = new Map<string, { controller: AbortController; url?: string; retryAt?: number }>();
  private readonly uploads = new Map<string, Promise<string | undefined>>();
  private refresh?: Promise<string | null | undefined>;

  constructor(
    room: string,
    private token: string,
    private readonly onImage: () => void,
    private readonly refreshToken?: (signal: AbortSignal) => Promise<string | null | undefined>,
  ) {
    this.base = "/api/rooms/" + encodeURIComponent(room) + "/profile-backgrounds";
  }

  private async renewToken(rejectedToken: string) {
    if (rejectedToken !== this.token) return true;
    if (!this.refreshToken) return false;
    this.refresh ??= this.refreshToken(this.lifetime.signal).finally(() => { this.refresh = undefined; });
    const token = await this.refresh;
    if (!token || token === rejectedToken) return false;
    this.token = token;
    return true;
  }

  private async request<T>(
    url: string,
    read: (response: Response) => Promise<T>,
    body?: Blob,
    signal = this.lifetime.signal,
  ) {
    let refreshed = false;
    for (let delay = 500; !signal.aborted; delay = Math.min(delay * 2, 15_000)) {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      const timer = setTimeout(abort, 30_000);
      signal.addEventListener("abort", abort, { once: true });
      try {
        const token = this.token;
        const response = await fetch(url, {
          method: body ? "POST" : "GET",
          body,
          headers: { Authorization: "Bearer " + token },
          signal: attempt.signal,
        });
        if (response.ok) return await read(response);
        void response.body?.cancel().catch(() => {});
        if (response.status === 401) {
          if (refreshed || !await this.renewToken(token)) return;
          refreshed = true;
          continue;
        }
        const retryable = response.status === 408 || response.status === 429 ||
          (!body && response.status === 404) || response.status >= 500;
        if (!retryable) return;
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
    let upload = this.uploads.get(dataUrl);
    if (!upload) {
      upload = this.request(this.base, async (response) => {
        const { asset } = await response.json();
        if (typeof asset !== "string" || !ASSET_ID.test(asset)) throw Error("Missing background asset ID");
        return asset;
      }, backgroundDataBlob(dataUrl)).then((asset) => {
        if (!asset) this.uploads.delete(dataUrl);
        return asset;
      });
      this.uploads.set(dataUrl, upload);
    }
    return upload;
  }

  get(asset: unknown, active: Set<string>, load = true) {
    if (typeof asset !== "string" || !ASSET_ID.test(asset)) return;
    active.add(asset);
    let image = this.images.get(asset);
    if (load && (!image || (image.retryAt && Date.now() >= image.retryAt))) {
      const pending: NonNullable<typeof image> = { controller: new AbortController() };
      image = pending;
      this.images.set(asset, pending);
      void this.request(this.base + "/" + asset, response => response.blob(), undefined, pending.controller.signal).then((blob) => {
        if (pending.controller.signal.aborted) return;
        if (!blob) {
          pending.retryAt = Date.now() + 15_000;
          return;
        }
        pending.url = URL.createObjectURL(blob);
        this.onImage();
      });
    }
    return image?.url;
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
