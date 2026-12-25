import os from "node:os";
import path from "node:path";

// Where runs and user-added documents are written. Locally that is .data/ in the
// project. On Vercel the deployment filesystem is read-only and only the OS temp
// dir is writable, so data lives there: it survives while the instance is warm,
// not across deploys or cold starts. TRACER_DATA_DIR overrides both.
export const DATA_DIR =
  process.env.TRACER_DATA_DIR ||
  (process.env.VERCEL ? path.join(os.tmpdir(), "tracer") : path.join(process.cwd(), ".data"));

// True when another request may land on an instance that does not have this one's data.
export const EPHEMERAL = !!process.env.VERCEL && !process.env.TRACER_DATA_DIR;

// Recorded example runs shipped with the repo (read-only), so a fresh deploy has
// runs to replay. Regenerate with `npx tsx scripts/record-examples.ts`.
export const EXAMPLE_RUN_DIR = path.join(process.cwd(), "examples", "runs");
