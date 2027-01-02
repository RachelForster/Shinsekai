import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { Type } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const THINKING_GEMINI =
  /^(?:models\/)?gemini-(?:2\.5-(?:pro|flash(?!-lite|-image))|[3-9](?!.*image)|(?:pro|flash|flash-lite)-latest)/;

// Add host definitions while preserving the native tools selected at startup.
export default function (pi: ExtensionAPI) {
  const definitions = JSON.parse(
    readFileSync(process.env.SHINSEKAI_PI_TOOLS!, "utf8"),
  );
  const hostNames = new Set(
    definitions.map((definition: any) => definition.nativeName),
  );
  pi.on("session_start", async () => {
    const names = definitions.map((definition: any) => definition.nativeName);
    pi.setActiveTools([...new Set([...pi.getActiveTools(), ...names])]);
    await requestHost({
      kind: "ready",
      names,
      activeTools: pi.getActiveTools(),
      gate: process.env.SHINSEKAI_PI_TOOL_GATE === "1",
    });
  });
  // Gemini reports its thinking only on request. Nothing else is set, so each
  // model keeps its own thinking level; models that cannot think are left alone.
  pi.on("before_provider_request", (event: any, ctx: any) => {
    const model = ctx?.model;
    if (
      model?.api !== "google-generative-ai" ||
      !THINKING_GEMINI.test(String(model.id)) ||
      !event.payload?.config ||
      event.payload.config.thinkingConfig
    )
      return undefined;
    return {
      ...event.payload,
      config: {
        ...event.payload.config,
        thinkingConfig: { includeThoughts: true },
      },
    };
  });
  if (process.env.SHINSEKAI_PI_TOOL_GATE === "1") {
    // Built-in tools run only after the host checked (and pinned) their target.
    // Pi awaits this handler before executing; a throw also blocks the call.
    pi.on("tool_call", async (event: any) => {
      if (hostNames.has(event.toolName)) return undefined;
      let verdict: any;
      try {
        verdict = await requestHost({
          kind: "check",
          check: {
            callId: event.toolCallId,
            toolName: event.toolName,
            arguments: event.input ?? {},
            processId: process.pid,
          },
        });
      } catch {
        return { block: true, reason: "Host permission check is unavailable" };
      }
      if (!verdict || verdict.allow !== true)
        return {
          block: true,
          reason: String(verdict?.reason || "Blocked by host policy"),
        };
      if (verdict.arguments && typeof verdict.arguments === "object") {
        // The validated argument object itself is what Pi executes with.
        for (const key of Object.keys(event.input)) delete event.input[key];
        Object.assign(event.input, verdict.arguments);
      }
      return undefined;
    });
    pi.on("tool_result", async (event: any) => {
      if (hostNames.has(event.toolName)) return undefined;
      try {
        await requestHost({
          kind: "settle",
          settlement: {
            callId: event.toolCallId,
            toolName: event.toolName,
            isError: Boolean(event.isError),
          },
        });
      } catch {
        // The host verifies unsettled writes from the file content instead.
      }
      return undefined;
    });
  }
  for (const definition of definitions) {
    pi.registerTool({
      name: definition.nativeName,
      label: definition.name,
      description: `Host tool ${definition.name}: ${definition.description}`,
      parameters: Type.Unsafe(definition.inputSchema),
      async execute(callId, arguments_, signal) {
        const result: any = await requestHost(
          {
            call: { callId, name: definition.name, arguments: arguments_ },
          },
          signal,
        );
        if (!result.ok)
          throw new Error(result.error?.code || "Host tool failed");
        return {
          content: [{ type: "text", text: JSON.stringify(result.data) }],
          details: {
            artifactRefs: result.artifactRefs,
            effects: result.effects,
          },
        };
      },
    });
  }
}

function requestHost(request: object, signal?: AbortSignal): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({
      host: "127.0.0.1",
      port: Number(process.env.SHINSEKAI_PI_HOST_PORT),
    });
    let body = Buffer.alloc(0);
    const abort = () => socket.destroy(new Error("Host call cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    socket.on("connect", () => {
      if (signal?.aborted) return abort();
      socket.write(
        JSON.stringify({
          token: process.env.SHINSEKAI_PI_HOST_TOKEN,
          ...request,
        }) + "\n",
      );
    });
    socket.on("data", (chunk) => {
      body = Buffer.concat([body, chunk]);
      if (body.length > 1024 * 1024) {
        socket.destroy(new Error("Host result exceeds the frame limit"));
        return;
      }
      const newline = body.indexOf(10);
      if (newline >= 0) {
        try {
          resolve(JSON.parse(body.subarray(0, newline).toString("utf8")));
        } catch {
          reject(new Error("Invalid host response"));
        }
        socket.end();
      }
    });
    socket.on("error", reject);
    socket.on("close", () => {
      signal?.removeEventListener("abort", abort);
      reject(new Error("Host tool connection closed"));
    });
  });
}
