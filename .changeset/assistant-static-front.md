---
"@kamubase/core": patch
---

The `chat` app's own front page is static: its heading, texts and colours no longer come from the assistant's settings in the database, so the editor's preview (which runs on test data) shows the same page as the live app. The texts are `front` in `src/assistant/text.ts`; the name, greeting, colour and suggested questions set at run time show in the chat. The test data no longer sets a colour of its own.
