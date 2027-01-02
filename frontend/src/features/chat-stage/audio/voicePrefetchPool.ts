type BlobFetcher = (url: string) => Promise<Blob>;

interface ObjectUrls {
  create: (blob: Blob) => string;
  revoke: (url: string) => void;
}

interface PoolEntry {
  blobUrl: string | null;
}

/** How many clips may wait for room, per pool slot; past that a new clip is simply played from the network. */
const WAITING_PER_SLOT = 4;

const browserObjectUrls: ObjectUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
};

function fetchVoiceBlob(url: string): Promise<Blob> {
  const request = new URL(url, window.location.href);
  // TTS can reuse its file names; never take the bytes of an earlier clip of the same name.
  request.searchParams.set("prefetch", `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  return fetch(request.toString(), { cache: "no-store" }).then((response) => {
    if (!response.ok) throw new Error(`voice prefetch failed: HTTP ${response.status}`);
    return response.blob();
  });
}

/**
 * Downloads the clips of a split line ahead of their turn. The backend announces each clip as soon as it is
 * synthesized; when its turn to play comes the bytes are already here, so it starts without waiting on the
 * network (over the phone connection that wait was the gap heard between clips). A clip that is not here yet
 * plays from the network as before.
 *
 * Clips play in the order they are announced. So when the pool is full, a new clip waits (only its address is
 * kept) until a clip ahead of it is played: the next clip to play is never pushed out by one that plays later.
 * And when a clip is taken, the clips announced before it were skipped and are dropped.
 */
export class VoicePrefetchPool {
  private readonly entries = new Map<string, PoolEntry>();
  /** Announced while the pool was full, oldest first; downloaded as room frees up. */
  private readonly waiting: string[] = [];
  /** Clips handed over by [take] and not yet released: only these are this pool's to free. */
  private readonly handedOut = new Set<string>();

  constructor(
    private readonly fetchBlob: BlobFetcher = fetchVoiceBlob,
    private readonly limit = 8,
    private readonly objectUrls: ObjectUrls = browserObjectUrls,
  ) {}

  /** Starts downloading [url]; a clip announced again under the same name replaces the older one. */
  prefetch(url: string) {
    const key = url.trim();
    if (!key) return;
    this.drop(key);
    this.unwait(key);
    // Through the waiting line even when there is room, so a clip never gets ahead of one announced before it.
    if (this.waiting.length < this.limit * WAITING_PER_SLOT) this.waiting.push(key);
    this.fill();
  }

  /** Hands over the downloaded clip for [url] (release it after playing), or null when it is not here yet. */
  take(url: string): string | null {
    const key = url.trim();
    const entry = this.entries.get(key);
    if (entry) {
      // Entries are kept in the order they were announced: the ones ahead of this clip were skipped.
      for (const earlier of [...this.entries.keys()]) {
        if (earlier === key) break;
        this.drop(earlier);
      }
      // Taken or not, this announcement is used up: a later one of the same name is a new clip.
      this.entries.delete(key);
      if (entry.blobUrl) this.handedOut.add(entry.blobUrl);
      this.fill();
      return entry.blobUrl;
    }
    const waitingAt = this.waiting.indexOf(key);
    if (waitingAt >= 0) {
      // Everything downloaded or queued before it was skipped.
      for (const skipped of [...this.entries.keys()]) this.drop(skipped);
      this.waiting.splice(0, waitingAt + 1);
      this.fill();
    }
    return null;
  }

  /** Frees a clip handed over by [take]; any other source, a blob made elsewhere included, is left alone. */
  release(src: unknown) {
    if (typeof src !== "string" || !this.handedOut.delete(src)) return;
    this.objectUrls.revoke(src);
  }

  clear() {
    this.waiting.length = 0;
    for (const key of [...this.entries.keys()]) this.drop(key);
    for (const src of this.handedOut) this.objectUrls.revoke(src);
    this.handedOut.clear();
  }

  get size() {
    return this.entries.size;
  }

  private download(key: string) {
    const entry: PoolEntry = { blobUrl: null };
    this.entries.set(key, entry);
    this.fetchBlob(key).then(
      (blob) => {
        if (this.entries.get(key) === entry) entry.blobUrl = this.objectUrls.create(blob);
      },
      () => {
        if (this.entries.get(key) !== entry) return;
        this.entries.delete(key);
        this.fill();
      },
    );
  }

  private fill() {
    while (this.entries.size < this.limit && this.waiting.length > 0) this.download(this.waiting.shift()!);
  }

  private unwait(key: string) {
    const at = this.waiting.indexOf(key);
    if (at >= 0) this.waiting.splice(at, 1);
  }

  private drop(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.blobUrl) this.objectUrls.revoke(entry.blobUrl);
  }
}
