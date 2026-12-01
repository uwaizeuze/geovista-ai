/* eslint-disable @typescript-eslint/no-require-imports -- Node CommonJS smoke harness. */
const assert = require("node:assert/strict");

const deploymentOrigin = require("./scripts/deployment-origin.cjs");

async function post(origin, message, accept) {
  return fetch(new URL("/api/ai/chat", origin), {
    method: "POST",
    headers: { Accept: accept, "Content-Type": "application/json" },
    body: JSON.stringify({ message, citySlug: "paris" }),
    signal: AbortSignal.timeout(45000),
  });
}

(async () => {
  const origin = deploymentOrigin(process.argv[2]);
  const json = await post(origin, "Turn on traffic", "application/json");
  assert.equal(json.status, 200);
  const response = await json.json();
  assert.equal(response.mapActions[0]?.type, "toggleLayer");
  console.log("JSON chat returned a validated traffic layer action.");

  const stream = await post(origin, "Find details of the Eiffel Tower", "application/x-ndjson");
  assert.equal(stream.status, 200);
  assert.ok(stream.headers.get("content-type")?.includes("application/x-ndjson"));
  const frames = (await stream.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(frames[0].type, "status");
  const final = frames.at(-1);
  assert.equal(final.type, "result");
  console.log(JSON.stringify({
    engine: final.payload.engine,
    streamedTextFrames: frames.filter((event) => event.type === "text").length,
    toolFrames: frames.filter((event) => event.type === "tool").length,
    finalReplyPresent: Boolean(final.payload.reply),
  }));
})().catch((error) => {
  console.error(error.name, error.message);
  process.exitCode = 1;
});
