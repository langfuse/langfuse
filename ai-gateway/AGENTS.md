# Agent guidelines for `ai-gateway`

- Recover poisoned locks with `PoisonError::into_inner` instead of failing the request.
- Command methods that mutate, parse, extract, or drive a lifecycle use verb-object names (`record_response`, `push_bytes`, `apply_baggage`); never name one after the payload it consumes (`response`, `bytes`, `event`, `item`).
