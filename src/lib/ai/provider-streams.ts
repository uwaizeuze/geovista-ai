import { readSse } from "@/lib/ai/chat-stream";

export type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
};

export type GeminiResponse = {
  candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
  error?: unknown;
};

export async function readGeminiParts(
  response: Response,
  onText?: (text: string) => void,
): Promise<GeminiPart[]> {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    const parsed = await response.json() as GeminiResponse;
    return parsed.candidates?.[0]?.content?.parts ?? [];
  }
  const parts: GeminiPart[] = [];
  let callingTool = false;
  for await (const chunk of readSse<GeminiResponse>(response.body)) {
    if (chunk.error) throw new Error("Gemini streaming request failed");
    const next = chunk.candidates?.[0]?.content?.parts ?? [];
    parts.push(...next);
    callingTool ||= next.some((part) => Boolean(part.functionCall));
    if (!callingTool) {
      for (const part of next) if (!part.thought && part.text) onText?.(part.text);
    }
  }
  return parts;
}

type OpenAIToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type OpenAIMessage = { role?: string; content?: string | null; tool_calls?: OpenAIToolCall[] };
type OpenAIChunk = {
  choices?: Array<{
    message?: OpenAIMessage;
    delta?: {
      content?: string | null;
      tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  error?: unknown;
};

export async function readOpenAIMessage(
  response: Response,
  onText?: (text: string) => void,
): Promise<OpenAIMessage | undefined> {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    const parsed = await response.json() as OpenAIChunk;
    return parsed.choices?.[0]?.message;
  }
  let content = "";
  const calls = new Map<number, OpenAIToolCall>();
  for await (const chunk of readSse<OpenAIChunk>(response.body)) {
    if (chunk.error) throw new Error("OpenAI streaming request failed");
    const delta = chunk.choices?.[0]?.delta;
    for (const piece of delta?.tool_calls ?? []) {
      const call = calls.get(piece.index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
      call.id += piece.id ?? "";
      call.function.name += piece.function?.name ?? "";
      call.function.arguments += piece.function?.arguments ?? "";
      calls.set(piece.index, call);
    }
    if (delta?.content) {
      content += delta.content;
      if (!calls.size) onText?.(delta.content);
    }
  }
  return {
    role: "assistant",
    content: content || null,
    ...(calls.size && { tool_calls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call) }),
  };
}
