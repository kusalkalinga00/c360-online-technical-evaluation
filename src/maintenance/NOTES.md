# Predictive maintenance score - POC notes

Pausing this branch for now. Quick heuristic works end-to-end in isolation
but I don't trust the numbers yet:

- Haven't checked whether `batteryLevel` is consistently numeric across the
  fleet - if some devices are still sending it differently this will
  silently produce garbage scores.
- No handling yet for vehicles with very few readings.
- No tests.

Picking this back up once the backlog item is actually prioritized.
