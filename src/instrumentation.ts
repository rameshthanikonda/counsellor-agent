import { type Instrumentation } from "next";

/** Every unhandled server error (pages, route handlers, proxy) is recorded by our error tracker. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./lib/server/errors");
  const e = err instanceof Error ? err : new Error(String(err));
  const digest = typeof err === "object" && err !== null && "digest" in err ? ` (digest ${String((err as { digest: unknown }).digest)})` : "";
  await reportError({
    source: "server",
    message: `${e.message}${digest}`,
    stack: e.stack,
    path: `${request.method} ${request.path.split("?")[0]} [${context.routeType}]`,
  });
};
