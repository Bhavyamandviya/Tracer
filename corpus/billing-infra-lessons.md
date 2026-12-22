---
title: Lessons from Building Usage Billing
source: Quarry Labs engineering blog (fictional company)
published: 2026-04
---
## Metering is a data pipeline

Usage billing is a data pipeline before it is a billing feature. Every billable event needs an idempotency key, a timestamp from the source system, and a customer identifier that never changes. Duplicate events were our most common billing bug, and idempotency keys removed nearly all of them.

## Invoices customers can audit

Customers dispute what they cannot verify. We added a usage breakdown to every invoice that links to the underlying events, and billing disputes fell by 70% within two months.

## Spend controls

Surprise invoices are the fastest way to lose trust. Customers can set a monthly budget, receive alerts as they approach it, and choose whether to block usage or keep going at the cap. Customers who set a budget churned less than customers who did not.

## Reconciliation

Run a daily reconciliation between the metering pipeline and the billing provider. Small drift between the two systems compounds quickly, and finding a mismatch at month end is far more expensive than finding it the same day.
