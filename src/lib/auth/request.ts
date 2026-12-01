import { isIP } from "node:net";

export function hasTrustedMutationOrigin(request: { headers: Headers; nextUrl: { origin: string } }): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  return !origin || origin === request.nextUrl.origin;
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<{ data: unknown; oversized: boolean }> {
  if (Number(request.headers.get("content-length")) > maxBytes) return { data: null, oversized: true };
  if (!request.body) return { data: null, oversized: false };

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { data: null, oversized: true };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { data: JSON.parse(text + decoder.decode()) as unknown, oversized: false };
  } catch {
    return { data: null, oversized: false };
  } finally {
    reader.releaseLock();
  }
}

export function clientRateIdentifier(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded && isIP(forwarded) ? forwarded : "unknown";
}
