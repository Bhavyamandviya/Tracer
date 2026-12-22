---
title: "AI Unit Economics in Practice"
source: Brightwire engineering notes (fictional)
published: 2026-09
---
## Cost is an engineering problem

The cost of an AI feature is mostly decided by architecture, not by the model price list. With prompt caching, request routing and careful context management, well-architected AI features can keep gross margin above 75%, close to traditional SaaS.

## Techniques that moved the number

Prompt caching was the biggest single lever: reusing a stable system prompt and shared documents cut input cost by more than half for our chat features. Routing simple requests to a smaller model and reserving the largest model for hard tasks cut average cost per request by about 40%. Trimming retrieved context to the passages that matter reduced cost and improved answer quality at the same time.

## Measure cost per outcome

Track cost per completed task, not cost per request. A cheaper request that fails and needs a retry is not cheaper. We attach the model cost to each user-visible outcome in our analytics so product managers see margin per feature.

## Guardrails

Every AI feature should have a per-account budget, rate limits, and an alert when an account's cost exceeds what its plan earns. One runaway integration can erase a month of margin.
