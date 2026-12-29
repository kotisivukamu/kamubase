---
"@kamubase/core": patch
---

The `chat` app (assistant blueprint) reads the language model's address and name also from secrets named `ASSISTANT_LLM_URL` and `ASSISTANT_LLM_MODEL`, so an instance on a hosting platform that sets only secrets can use an API other than OpenAI's.
