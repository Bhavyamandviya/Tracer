# Tracer: multi-agent research you can audit

Tracer answers a hard question with a team of agents and shows its work. A **planner** splits the question into research angles, **researchers** search and read documents in parallel, a **writer** drafts a brief where every claim carries a citation, a **citation check** (plain code, not an LLM) finds each quote in its source, and a **critic** grades every claim and points out where sources contradict each other.

You watch all of it happen live: an agent graph, a trace of every tool call, and a report that fills in as the critic reviews it. Click any citation to see the exact sentence highlighted in its source passage.

![A finished run: agent graph, tool-call trace and a cited report](docs/report.jpg)

## Try it in one minute (no API key)

```bash
npm install
npm run dev      # http://localhost:3000
```

Pick a suggested question. Without credentials, Tracer runs its **offline engine**: the same pipeline, events and UI, with deterministic heuristics standing in for the LLM. Nothing is mocked: every run really searches the corpus, reads passages, checks quotes and looks for contradictions. The four example runs under Recent runs were recorded the same way (`npx tsx scripts/record-examples.ts`) so a fresh deploy has something to replay.

To run real Claude agents:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
cp .env.example .env.local   # set ANTHROPIC_API_KEY, or TRACER_ENGINE=claude if you used ant auth login
```

The UI then offers a **Claude agents** toggle. All agents use `claude-opus-5-6` by default (override with `TRACER_MODEL`). Claude Opus 5.6 requires an organization with 30-day data retention. Under zero data retention, set `TRACER_MODEL=claude-opus-5-5`.

## Screenshots

| Live run | Citation drawer |
| --- | --- |
| ![Researchers working in parallel while the trace streams](docs/live-run.jpg) | ![Quote highlighted in its source, with the disputing source below](docs/source-drawer.jpg) |

![Home page with suggested questions, recent runs and the corpus](docs/home.jpg)

## Architecture

```
            ┌────────────┐
question ──▶│  Planner   │ 3-4 sub-questions
            └─────┬──────┘
      ┌───────────┼───────────┬───────────┐      parallel tool loops:
 ┌────▼────┐ ┌────▼────┐ ┌────▼────┐ ┌────▼────┐   search_corpus
 │   R1    │ │   R2    │ │   R3    │ │   R4    │   read_passage
 └────┬────┘ └────┬────┘ └────┬────┘ └────┬────┘   submit_findings
      └───────────┴─────┬─────┴───────────┘
                  ┌─────▼─────┐
                  │  Writer   │ claims + {passage_id, quote}
                  └─────┬─────┘
                  ┌─────▼─────┐
                  │ Citation  │ deterministic: is the quote in the passage?
                  │  check    │ exact / fuzzy / missing + character span
                  └─────┬─────┘
                  ┌─────▼─────┐
                  │  Critic   │ supported / partial / unsupported + contradictions
                  └───────────┘
```

Every step emits a typed event (`src/lib/types.ts`) into an append-only log:

```
run.started → agent.started → tool.call → tool.result → findings → report
→ sources → citations.checked → critique → run.finished
```

- **Server** (`src/lib/runs.ts`): runs live in an in-memory registry, fan events out to subscribers, and are written to `.data/runs/<id>.json` when they finish (on Vercel, whose filesystem is read-only, to the OS temp dir instead, which lasts only while the instance is warm; `TRACER_DATA_DIR` overrides). Recorded examples in `examples/runs/` are listed alongside them.
- **Transport** (`src/lib/sse.ts`, `src/lib/run-client.ts`): Server-Sent Events. The `POST` that starts a run also streams it, so a run never depends on a second request reaching the same serverless instance. If the stream goes silent for longer than the 15-second heartbeat, the page says so and offers to run the question again. The browser keeps its own finished runs in `localStorage`. `GET /api/runs/[id]/events` replays stored runs and, on a single server, re-attaches to one mid-run after a reload. On Vercel a reload stops the run, and the page offers to run it again.
- **Client** (`src/lib/reduce.ts`): one pure reducer turns `RunEvent[]` into the whole UI state. The live view, the replay scrubber and the run list all use it.
- **Engines** (`src/lib/engine/`): `claude.ts` and `offline.ts` implement the same four-method `Engine` interface. The orchestrator owns sequencing, parallelism and events, so engines only describe what an agent does.
- **Retrieval** (`src/lib/corpus.ts`): markdown documents are split into paragraph passages with stable ids (`doc#3`) and indexed with BM25, with headings and titles weighted in. You can add your own documents from the home page.

### The Claude engine

- **Planner, writer, critic**: single calls with structured outputs (`messages.parse` + Zod), retried once on a schema failure.
- **Researchers**: a manual tool-use loop per sub-question, run concurrently. Tools are `strict`, inputs are validated before they run, and `submit_findings` ends the loop. The loop is written by hand rather than with a runner so each tool call and its result stream to the UI as they happen.
- Adaptive thinking with summarized display; the summaries appear in the trace as each agent's reasoning.
- Token usage and cost are tallied per run and shown in the header.
- Server-side refusal fallback (`fallbacks: "default"`) is enabled on every call.

## What's interesting here

1. **Citations are verified by code, not trusted.** The citation check runs after the writer and doesn't use an LLM: it looks for each quoted sentence in the cited passage, falls back to an in-order fuzzy match, and stores the character span. The drawer highlights exactly that span. A model that invents a quote gets a red `✕` chip, whatever the critic says.
2. **Contradictions come out into the open.** The critic compares sources against each other. In the offline engine, a numeric detector pairs statements about the same metric (NRR, trial conversion, churn, AI gross margin) that differ materially. The demo corpus has several such disagreements planted on purpose.
3. **Event sourcing makes debugging a UI feature.** Because state is `reduce(events)`, replay and time-travel cost nothing extra. Drag the scrubber to see exactly what each agent knew at second 3.
4. **One pipeline, two engines.** The offline engine isn't a mock. It plans by research angle, runs real BM25 searches, follows leads by heading, picks findings by relevance, and avoids passages other researchers already claimed. That keeps the demo free and deterministic while exercising every code path the Claude engine uses.
5. **Graceful partial failure.** A researcher that errors is marked failed on the graph, and the run continues with the others.

## The demo corpus

`corpus/` contains 16 short documents about SaaS pricing, trials, churn, activation, expansion, billing and AI unit economics. **All sources, companies and figures are fictional**, written for this project; the app notes that they are illustrative. Some contradict each other on purpose so the critic has something to find. Replace or extend them with your own markdown (front matter: `title`, `source`, `published`), or paste documents into the app.

## Project layout

```
corpus/                     seeded markdown sources
examples/runs/              recorded example runs (scripts/record-examples.ts)
src/lib/types.ts            event protocol and domain types
src/lib/reduce.ts           events → UI state (shared by client and server)
src/lib/runs.ts             run registry, SSE fan-out, persistence
src/lib/sse.ts              run → SSE response
src/lib/run-client.ts       starts and follows runs in the browser
src/lib/datadir.ts          where runs and user documents are stored
src/lib/corpus.ts           loading, chunking, BM25, user documents
src/lib/engine/
  orchestrator.ts           planner → researchers ∥ → writer → check → critic
  context.ts                per-run context: tools, usage, events
  claude.ts                 Claude engine (tool loops + structured outputs)
  offline.ts                heuristic engine
  verify.ts                 quote verification + numeric contradiction finder
src/components/run/         agent graph, trace, report, source drawer
src/app/api/                runs, SSE stream, corpus, passages
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build && npm start` | Production build |
| `npm run lint` | ESLint |

Stack: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Server-Sent Events, Anthropic TypeScript SDK, Zod.
