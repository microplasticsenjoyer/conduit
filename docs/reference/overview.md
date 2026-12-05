# Product overview

> Reference, split out of `CONTRIBUTING.md`. `CONTRIBUTING.md` keeps the short
> version of every rule here; this file keeps the detail.

## What this is

A private web tool for an EVE Online corporation. It started as a Jita item
appraiser and grew into a multi-feature corp dashboard. The whole app sits
behind EVE SSO login and is gated to members of one corporation — with one
carve-out: **paid guest access** (time-boxed, ISK-paid, granted manually by
leadership from Admin → Guests) lets a non-corp character use the Appraise /
LP Store / Hunt (Ratters and Fights) / Warzone / Map tabs until the grant expires, plus any
**add-ons leadership hand-picks for that guest** (0.108.0 — `guest_access.features`,
keys from `_guest.js`'s `GUEST_FEATURES`; **Industry** is the first); everything
else corp-internal stays hidden and server-side locked. Major features, one per
top-level tab:
