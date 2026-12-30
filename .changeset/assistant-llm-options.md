---
"@kamubase/core": patch
---

The `chat` app (assistant blueprint) sends the provider's own request fields from `ASSISTANT_LLM_OPTIONS` (a JSON object, as a secret or a plain variable) with every request to the language model. It is how a model that thinks by default is told not to, which DeepSeek's API needs with tools: `{"thinking":{"type":"disabled"}}`.
