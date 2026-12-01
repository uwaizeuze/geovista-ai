import type { AgentResponsePayload, AgentToolExecution } from "@/lib/types/geo";

export type AgentProgress =
  | { type: "status"; status: "starting" | "reset" }
  | { type: "working"; tool: string }
  | { type: "tool"; execution: AgentToolExecution }
  | { type: "text"; text: string };

export type ChatStreamEvent = AgentProgress
  | { type: "result"; payload: AgentResponsePayload }
  | { type: "error"; message: string };

export const CHAT_STREAM_TYPE = "application/x-ndjson";

export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      buffered += decoder.decode(value, { stream: true });
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        yield buffered.slice(0, newline).replace(/\r$/, "");
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
      }
    }
    buffered += decoder.decode();
    if (buffered) yield buffered;
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function* readSse<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const data: string[] = [];
  for await (const line of readLines(body)) {
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    if (line === "" && data.length) {
      const event = data.join("\n");
      data.length = 0;
      if (event === "[DONE]") return;
      yield JSON.parse(event) as T;
    }
  }
  if (data.length && data[0] !== "[DONE]") yield JSON.parse(data.join("\n")) as T;
}

export async function readChatResponse(
  response: Response,
  onProgress: (event: AgentProgress) => void,
): Promise<AgentResponsePayload> {
  if (!response.ok) {
    if (response.status === 429) throw new Error("Too many requests. Try again shortly.");
    throw new Error("The assistant could not process this request.");
  }
  if (!response.headers.get("content-type")?.includes(CHAT_STREAM_TYPE) || !response.body) {
    return response.json() as Promise<AgentResponsePayload>;
  }
  for await (const line of readLines(response.body)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as ChatStreamEvent;
    if (event.type === "result") return event.payload;
    if (event.type === "error") throw new Error(event.message);
    onProgress(event);
  }
  throw new Error("The assistant connection ended early. Try again.");
}
