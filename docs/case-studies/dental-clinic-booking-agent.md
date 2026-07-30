# Berns Dental — Booking Agent

`SAMPLE BLUEPRINT · demonstration build on a representative business · projections, not client results`

## The business

A two-dentist family clinic. Good reviews, steady patients, a clean five-page
website: services, team, prices, a contact page with a phone number and a
contact form that emails the front desk.

## What my research agent found

- **No chat, no online booking.** Every appointment starts with a phone call
  during office hours (Mon-Sat, 9:00-17:00).
- **The website already answers most questions** — prices, services,
  insurance accepted — but they're spread across three pages, and patients
  clearly aren't finding them: the clinic's Facebook page shows the same five
  questions asked again and again (price of cleaning, do you take my
  insurance, how do I move my appointment).
- **After-hours demand is real.** Facebook messages and form submissions
  cluster in the evening — when nobody answers until the next morning.
- **Brand voice:** warm, plain-spoken, reassuring. They say "we'll take care
  of you" a lot. No medical jargon anywhere on the site.

## The gap

A patient who decides at 9 p.m. to finally book that checkup has no way to do
it. By morning, the moment — and sometimes the patient — is gone.

## The agent I designed

**Persona:** "Bea from Berns Dental" — warm, unhurried, plain-spoken.
Answers like the front desk on a good day. Never diagnoses; anything clinical
goes to the dentists.

**Knowledge base (from their own content):** services with prices, accepted
insurance/HMO list, first-visit walkthrough, location and parking, hours,
cancellation policy.

**Top intents (with sample dialogues in the full blueprint):**
1. Book / move / cancel an appointment
2. "How much is X?" price checks
3. Insurance and HMO coverage
4. First-visit questions ("does a cleaning hurt", "how long will it take")
5. Emergency triage — pain now → route to the emergency line, immediately
6. Location, parking, hours

**Scripts:** friendly greeting with the three most common needs as buttons;
fallback that never bluffs ("I'll leave that one for the dentists — can I
take your number?"); hand-off that captures name + concern + preferred time
and emails the front desk a tidy summary.

**Integrations:** clinic calendar (or a booking link as v1), front-desk
email, emergency phone line, Facebook page (same agent, same brain).

**KPIs:** after-hours bookings captured, phone-call volume for routine
questions, no-show rate after automated reminders.

## Projected impact

Industry benchmarks for small clinics adding after-hours chat + booking:
20-35% of new bookings shift to self-serve, and reminder flows typically cut
no-shows by a quarter. For a clinic this size that's roughly a dozen
recovered appointments a month — the build pays for itself inside a quarter.
*(Projection from published benchmarks; a real deployment gets measured
against its own baseline.)*

## Offer mapping

This is a **Tier 2 build** (audit + full blueprint + deployed agent on
website and Facebook) with a monthly care plan for knowledge-base updates.
