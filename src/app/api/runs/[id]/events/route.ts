import { connection } from "next/server";
import { subscribe } from "@/lib/runs";
import type { RunEvent } from "@/lib/types";

// Server-Sent Events: replays the run's log, then streams new events live.
export async function GET(req: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  await connection();
  const { id } = await ctx.params;
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        controller.enqueue(encoder.encode("event: end\ndata: {}\n\n"));
        controller.close();
      };
      const send = (e: RunEvent) => {
        if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      };
      unsubscribe = subscribe(id, send, () => queueMicrotask(close));
      if (!unsubscribe) {
        controller.enqueue(encoder.encode(`event: missing\ndata: {}\n\n`));
        closed = true;
        controller.close();
        return;
      }
      heartbeat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(": ping\n\n"));
      }, 15000);
      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe?.();
      });
    },
    cancel() {
      clearInterval(heartbeat);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
