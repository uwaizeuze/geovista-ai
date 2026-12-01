import { describe, expect, it } from "vitest";
import type { AgentResponsePayload } from "@/lib/types/geo";
import { CHAT_STREAM_TYPE, readChatResponse } from "@/lib/ai/chat-stream";
import { readGeminiParts, readOpenAIMessage } from "@/lib/ai/provider-streams";

function streamResponse(text: string, contentType = "text/event-stream"): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  }), { headers: { "Content-Type": contentType } });
}

function sse(...chunks: unknown[]) {
  return streamResponse(chunks.map((value) => `data: ${JSON.stringify(value)}\r\n\r\n`).join("") + "data: [DONE]\r\n\r\n");
}

describe("Copilot streaming", () => {
  it("progressively decodes UTF-8 and ends with the authoritative result", async () => {
    const events: string[] = [];
    const payload = { reply: "नमस्ते", mapActions: [] } as unknown as AgentResponsePayload;
    const response = streamResponse([
      { type: "working", tool: "get_local_names" },
      { type: "text", text: "नमस्ते" },
      { type: "result", payload },
    ].map((value) => JSON.stringify(value)).join("\n"), CHAT_STREAM_TYPE);
    await expect(readChatResponse(response, (event) => { events.push(event.type === "text" ? event.text : event.type); })).resolves.toEqual(payload);
    expect(events).toEqual(["working", "नमस्ते"]);
  });

  it("rejects an interrupted response before applying map actions", async () => {
    const response = streamResponse('{"type":"text","text":"Incomplete"}\n', CHAT_STREAM_TYPE);
    await expect(readChatResponse(response, () => undefined)).rejects.toThrow("ended early");
  });

  it("keeps Gemini tool signatures and only streams user-facing text", async () => {
    const text: string[] = [];
    const parts = await readGeminiParts(sse(
      { candidates: [{ content: { parts: [{ thought: true, text: "internal" }, { text: "Here " }] } }] },
      { candidates: [{ content: { parts: [{ text: "is the route." }] } }] },
    ), (delta) => text.push(delta));
    expect(parts).toHaveLength(3);
    expect(text.join("")).toBe("Here is the route.");
    const [toolCall] = await readGeminiParts(sse({
      candidates: [{ content: { parts: [{ functionCall: { name: "get_route" }, thoughtSignature: "opaque" }] } }],
    }));
    expect(toolCall.thoughtSignature).toBe("opaque");
  });

  it("assembles streamed OpenAI tool arguments in order", async () => {
    const message = await readOpenAIMessage(sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "get_route", arguments: '{"origin":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"Dal Lake","destination":"Hari Parbat"}' } }] } }] },
    ));
    expect(message?.tool_calls?.[0]).toEqual({
      id: "call_1", type: "function", function: {
        name: "get_route", arguments: '{"origin":"Dal Lake","destination":"Hari Parbat"}',
      },
    });
  });
});
