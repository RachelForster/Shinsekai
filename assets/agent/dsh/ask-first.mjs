// Turns every tool call DSH would simply run into a question for the client (Shinsekai).
export const name = "shinsekai-ask-first";

export function apply(ctx) {
  ctx.on("tools/pre-execute", async (exec, next) => {
    const decision = await next();
    return decision.kind === "allow" ? { kind: "ask", reason: "Shinsekai checks each step" } : decision;
  });
}
