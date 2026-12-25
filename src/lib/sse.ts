import { subscribe } from "./runs";
import type { RunEvent } from "./types";

/**
 * Server-Sent Events response for a run: replays its log, then streams new events.
 * `intro` is sent first as an `event: run` frame. `onDisconnect` fires if the client
 * goes away before the run ends.
 */
export function runStream(id: string, opts: { intro?: unknown; onDisconnect?: () => void; status?: number } = {}): Response {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (frame: string) => {
        if (!closed) controller.enqueue(encoder.encode(frame));
      };
      const close = (frame: string) => {
        if (closed) return;
        write(frame);
        closed = true;
        clearInterval(heartbeat);
        controller.close();
      };
      if (opts.intro) write(`event: run\ndata: ${JSON.stringify(opts.intro)}\n\n`);
      heartbeat = setInterval(() => write(": ping\n\n"), 15000);
      const send = (e: RunEvent) => write(`data: ${JSON.stringify(e)}\n\n`);
      unsubscribe = subscribe(id, send, () => queueMicrotask(() => close("event: end\ndata: {}\n\n")));
      if (!unsubscribe) close("event: missing\ndata: {}\n\n");
    },
    cancel() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe?.();
      opts.onDisconnect?.();
    },
  });

  return new Response(stream, {
    status: opts.status ?? 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
