import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/ai/chat/route";
import { CHAT_STREAM_TYPE, readChatResponse } from "@/lib/ai/chat-stream";

const reply = vi.hoisted(() => ({ reply: "GeoVista route verified", mapActions: [] }));

vi.mock("@/lib/auth/session", () => ({
  checkRateLimit: () => ({ allowed: true, resetInSeconds: 0 }),
}));

vi.mock("@/lib/ai/agent", () => ({
  runAutonomousAgent: ({ onProgress }: { onProgress?: (event: { type: "text"; text: string }) => void }) => {
    onProgress?.({ type: "text", text: "GeoVista route" });
    return Promise.resolve(reply);
  },
}));

function chat(body: unknown, accept: string): NextRequest {
  return new NextRequest("http://localhost/api/ai/chat", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { Accept: accept, "Content-Type": "application/json" },
  });
}

describe("Copilot chat API", () => {
  it("keeps JSON responses for existing consumers", async () => {
    const response = await POST(chat({ message: "Find a route" }, "application/json"));
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual(reply);
  });

  it("streams progress before returning the authoritative result", async () => {
    const response = await POST(chat({ message: "Find a route" }, CHAT_STREAM_TYPE));
    const events: string[] = [];
    await expect(readChatResponse(response, (event) => events.push(event.type))).resolves.toEqual(reply);
    expect(events).toEqual(["status", "text"]);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("validates viewport longitude and latitude before starting an agent", async () => {
    const response = await POST(chat({ message: "Find a route", context: { viewportCenter: [181, 45] } }, CHAT_STREAM_TYPE));
    expect(response.status).toBe(400);
  });
});
