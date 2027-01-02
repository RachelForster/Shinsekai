export async function fetchArchiveBytes(url: string): Promise<Uint8Array | null> {
  if (typeof fetch !== "function" || !url) {
    return null;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}
