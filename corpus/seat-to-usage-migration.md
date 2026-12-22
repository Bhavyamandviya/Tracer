---
title: "We moved from seats to usage: a postmortem"
source: Parcelbase engineering blog (fictional company)
published: 2025-11
---
## Why we switched

Parcelbase sells shipment tracking to mid-market retailers. Under per-seat pricing, customers shared logins to avoid paying for occasional users, and our largest accounts paid less per shipment than our smallest ones. We moved to pricing per tracked shipment in January 2025.

## What worked

Expansion became automatic. Within two quarters, 38% of accounts were paying more than under the old plan without any upsell conversation, and our sales team stopped negotiating seat counts. Smaller customers were happier because they paid for what they shipped.

## What hurt

The migration was harder than we planned. Three of our ten largest customers asked for a cap on their monthly bill within the first month, and one churned after a surprise invoice during the holiday peak. Our support queue doubled for six weeks because customers did not understand the new invoices. In hindsight, we should have shipped a usage dashboard and spend alerts before the first bill.

## What we would do again

We would move to usage again, but as a hybrid: a platform fee that covers a baseline volume, then a per-shipment rate above it. The platform fee kept revenue predictable, and grandfathering existing customers for one renewal cycle removed most of the pushback.
