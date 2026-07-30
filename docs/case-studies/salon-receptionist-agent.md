# Studio Luna — Receptionist Agent

`SAMPLE BLUEPRINT · demonstration build on a representative business · projections, not client results`

## The business

A three-chair hair salon with a strong Instagram (12k followers, daily
stories) and a one-page website that's mostly a gallery. Almost everything
happens in Instagram DMs.

## What my research agent found

- **The DM inbox is the business.** Booking requests, price questions,
  "do you have space Saturday?" — all DMs, all answered by the owner between
  clients, often the next day.
- **Instagram highlights already hold the answers** — price list, opening
  hours, color-care FAQ — but customers DM instead of reading highlights.
- **No booking system at all.** Appointments live in a paper diary. Story
  polls show repeated frustration: "I DMed you last week, no reply."
- **Brand voice:** playful, emoji-heavy, hype-y ("obsessed with this
  color!!"), Taglish mix. Very distinct — an agent that sounds corporate
  would feel wrong instantly.

## The gap

The owner is the receptionist, and she's holding scissors eight hours a day.
Every hour of DM lag is a client who books the salon that replied faster.

## The agent I designed

**Persona:** "Luna" — the salon's digital front desk. Mirrors the playful
voice (yes, including the emoji register — brand voice beats my own no-emoji
rule here, because the agent speaks for *their* brand, not mine). Knows
prices, availability rules, and aftercare basics.

**Knowledge base:** full price list per stylist and length, service duration
guide, color-work policies (strand test, deposits), aftercare FAQ, location.

**Top intents:**
1. Book / reschedule (captures service, stylist preference, two time options)
2. Price and duration checks
3. "Is there space today/this weekend?"
4. Color consult pre-questions (current color, history — packaged for the stylist)
5. Aftercare ("my toner faded", "can I wash tomorrow?")
6. Deposits and cancellation policy

**Scripts:** greeting that offers Book / Prices / Ask; a deposit-policy
explainer that stays friendly; hand-off that packages the conversation into
one summary message so the owner replies once, decisively.

**Integrations:** Instagram DMs first (that's where the customers are),
website chat second; a simple booking calendar replaces the paper diary;
deposit payments via a payment link.

**KPIs:** median DM response time, bookings captured outside work hours,
deposit-secured bookings (no-show proxy), owner minutes spent in the inbox.

## Projected impact

Benchmarks for appointment businesses moving DMs to instant-response agents:
median response time drops from hours to seconds, and roughly a third of
booking conversations complete without the owner touching them. The real
prize is the owner's evenings back. *(Projection from published benchmarks.)*

## Offer mapping

**Tier 2 build** (Instagram-first agent + booking calendar) with a care plan;
natural upsell to Tier 3 when they add a second location.
