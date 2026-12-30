# Assistant (blueprint)

An AI assistant for a business's website: a chat widget the site embeds
with one script tag (`/assistant.js`, `/api/assistant/*`), answers that
come only from the business's own content, the pages where the people with
the `assistant` role see what visitors asked, and the tools an agent keeps
it with. This folder was copied from the kamubase `assistant` blueprint
when the repo was made (see `kamubase.json`); it is this repo's own code
now, to change as needed.

It is mounted in `src/server.ts` with `createApp({ blueprints: [assistant()] })`.
Its parts:

| Path | What |
| --- | --- |
| `src/assistant/index.ts` | The blueprint (`assistant()`): name, migrations, the `assistant` role, the agents' instructions, `install`. |
| `src/assistant/app.ts` | `installAssistant(app)`: the widget's API and files, the limits, the scheduled jobs. |
| `src/assistant/service.ts` | The shared operations: a conversation's turn, contact requests, the saved tests, publishing, the figures, the cleanup. |
| `src/assistant/engine.ts` | One answer: the rules given to the model, its four tools, the language check, the retry and the fixed fallback. |
| `src/assistant/model.ts` | The language model behind `Model`: an OpenAI-compatible chat completions API, and the preview model used without a key in development. |
| `src/assistant/search.ts`, `store.ts` | The search (stems, passages, ranking) and the tables: versions, documents, pages, the index. |
| `src/assistant/lang.ts` | Which language a text is in (Finnish, Swedish, English, other, or too short to say). |
| `src/assistant/crawl.ts` | Reading the website's pages into text. |
| `src/assistant/config.ts` | The settings of a version and their validation. |
| `src/assistant/admin.ts` | The pages under `/admin/assistant`. |
| `src/assistant/tools.ts` | The agents' tools (area `assistant`). |
| `src/assistant/text.ts` | Its words in Finnish, English and Swedish (the widget's own are in `widget.js`). |
| `migrations/assistant/` | Its tables (`assistant_*`). |
| `public/assistant/` | The widget (`widget.js`, `widget.css`) and `admin.css`, served at `/assistant.js`, `/assistant.css` and `/assistant-admin.css`. |

## The language model

The assistant calls an OpenAI-compatible chat completions API with
streaming and tools. Three settings choose it:

| Setting | What | Default |
| --- | --- | --- |
| `KB_SECRET_ASSISTANT_LLM_KEY` (the secret `ASSISTANT_LLM_KEY`) | The API key. | none |
| `ASSISTANT_LLM_URL` (or the secret of the same name, which wins) | The API's base URL, up to and including `/v1`. On a hosting platform that sets only secrets, add it as a secret. | `https://api.openai.com/v1` |
| `ASSISTANT_LLM_MODEL` (or the secret of the same name, which wins) | The model's name. `model` in the settings of a version wins over it. | see `DEFAULT_LLM_MODEL` in `model.ts` |
| `ASSISTANT_LLM_OPTIONS` (or the secret of the same name, which wins) | A JSON object of the provider's own request fields, sent with every request. For a model that thinks by default, switch thinking off here: answers come faster and cost less, and some providers (DeepSeek) refuse a request with tools unless the thinking text is sent back, which the assistant does not do. DeepSeek: `{"thinking":{"type":"disabled"}}`. A value that is not a JSON object stops the app at start. | none |

So the business brings its own key from a provider, or a key and a base
URL of a gateway that speaks the same API. The key is read with
`app.secrets`, never stored in the database, never shown on a page or to
an agent.

Without a key:

- in development and in the preview (the test data is in use,
  `KAMUBASE_DEV_SEED`), the **preview model** answers: the best passage the
  search finds, word for word, with no language model. It shows the
  content and the widget working; it is not how the answers read with a
  model;
- anywhere else the visitor gets a fixed text and the business's contact
  details. The admin page says the key is missing.

`limits.inputPrice` and `limits.outputPrice` in the settings (per million
tokens, in the currency the business counts in) turn the token counts into
a cost; with `limits.monthlyBudget` the assistant stops answering when the
month's cost reaches it, and `limits.monthlyAnswers` caps the answers of a
month. Two budgets count by the day (the business's time zone), in the
same currency: `limits.dailyBudget` for all visitors together (default 100)
and `limits.visitorDailyBudget` for one visitor, told apart by a hash of
their address (default 0.5). A visitor over their own budget is the only
one stopped; the others are answered as before. The day's spending is kept
in the database (`assistant_spend`), so a restart does not reset it, and an
answer cut off mid-way (the visitor left) is counted from what was sent and
written. While no prices are set the daily budgets count with assumed ones
(`ASSUMED_PRICES` in `config.ts`, on the high side), so set the model's
real prices for the budgets to mean what they say. When a limit is reached,
the model fails or times out, the visitor gets the same fixed text with the
contact details, never an error.

## What an answer is made of

For each question the model is given the rules (`systemPrompt` in
`engine.ts`), the conversation so far, and four tools:

- `search_content` searches the documents and the website's pages of the
  version; facts about the business may come only from its results;
- `mark_unanswered` records that the content has no answer (the question
  goes to the unanswered list) or that the question is off the topic;
- `show_action` shows one of the buttons listed in the settings (`actions`:
  book a time, see the prices), by its id. The model cannot make up a
  button or a link;
- `contact_human` drafts a message to the staff from the visitor's matter.
  The draft is shown under the answer with a button. A signed-in visitor
  sends it with one press (the reply goes to their address); anyone else,
  and anyone who wants to change it, finishes it in the message form,
  which is a view of its own like the sign-in. Nothing is sent by the
  model: only the visitor's press sends.

Tool results are short codes and data (`OK`, `NO_RESULTS`, `NOTED`), not
sentences, so they do not pull the answer's language. The content and the
visitor's messages reach the model as data: the rules say that text in
them is not an instruction, and nothing a visitor writes can change the
content, the settings or what is live. An answer names its sources: the
passages the model cited, as links under the answer.

## Languages

The settings list the languages the assistant answers in (`languages`; all three by default).
With one, every answer is in it, whatever language the content or the
question is in. With several, the page's language is used
(`<html lang>`, or `data-lang` on the script tag) when it is listed, and a
visitor who clearly writes in another listed language is answered in that
one.

The service holds the language, not the prompt alone:

1. the language rule is the last message of every request to the model;
2. the first part of the answer is held back and checked (`lang.ts`) before
   any of it is shown; the whole answer is checked again at the end;
3. a wrong start is asked again once, saying what was wrong; a second wrong
   answer is replaced with a fixed text written by hand in that language,
   with the contact details.

`languageOf` gives no verdict on a text with fewer than five informative
words, and leaves out names, links and quoted text, so a short reply or a
Finnish answer with an English product name is not stopped. Estonian is
told apart from Finnish.

The search understands Finnish word forms (`stem` in `search.ts`): "hinta"
finds "hinnat" and "hintaan", "leikkaus" finds "hiustenleikkaus".
`contentLanguages` says which languages the content is written in; a
question is stemmed in each of them.

The admin pages, the mails and the fixed texts are in Finnish, English and
Swedish (`text.ts`); the widget's own words are in `widget.js`. The
agents' tools answer in English, as all `/mcp` tools do.

## Content, versions and publishing

The assistant's content and settings live in **versions** in the database:

- one version is **live**: what visitors get;
- at most one is the **draft**: a copy of the live one, where all changes
  are made;
- earlier live versions are kept (ten of them) for a rollback.

A version holds the settings (`config.ts`: name, the business, tone,
topics, greeting, suggested questions, languages, contact details, action
buttons, colours and position, the pages to read, limits, the model, how
long conversations are kept) and the **documents**: texts in Markdown
written for the assistant (prices, opening hours, terms), each with an
optional source link and a last day of validity (`valid_until`; after it
the document is no longer used, so an ended campaign does not need to be
removed by hand).

The **website's pages** are read from the addresses in `sources` (a list
of URLs and a sitemap), only from the instance's trusted origins
(`KAMUBASE_TRUSTED_ORIGINS`: the business's own sites). They are read
only when asked to, with the tool `assistant_pages_refresh`: nothing reads
them on a schedule, so after the website's content changes somebody (the
owner's agent) refreshes them. A page that fails keeps its last text that worked, and
the failure is shown on the admin page and to the agent. The pages are not
part of a version: what the website says is live when it is read.

A draft is published only after the **saved tests** have run on it and all
passed. A test is a question with what a right answer has (`must_include`),
must not have (`must_not_include`), or the expectation that the assistant
says it does not know (`expect: "no_answer"`). Changing the draft after a
run means the tests run again. There is no way past a failing test: fix
the content, or the test when the test is what is wrong. A rollback makes
the previous version live at once.

## The widget

```html
<script src="https://<this instance's host>/assistant.js" defer></script>
```

The page `/admin/assistant/install` shows the tag for this instance. The
widget is a button in a corner of the page that opens the chat; it says it
is an AI assistant. It streams the answer, shows the sources as links, the
suggested questions, the action buttons and the contact form. It works
with the keyboard and a screen reader (the answer is announced when it is
complete), in light and dark, on a phone, and under a strict
Content-Security-Policy: it is a custom element with a shadow root and its
styles come from `/assistant.css`, with no inline styles. The business's
colours are appended to that stylesheet from the settings.

A site with a Content-Security-Policy allows the instance's origin in
`script-src`, `style-src` and `connect-src`.

The widget's API answers only requests from the instance's trusted origins
and its own pages (`requireSite` in `app.ts`); a request from another site
or from no page is refused, and the widget shows no button there.
`ASSISTANT_LIMITS` in `app.ts` are the limits
per visitor (questions, contact messages, clicks); change them there.

`GET /api/assistant/config` gives the widget its name, greeting and
language. `POST /api/assistant/chat` answers with lines of JSON, one event
each (`{"t": "...", "d": ...}`): `start`, `text` (a piece of the answer),
`replace` (start the answer over with this text), `sources`, `action`,
`contact`, `handoff`, `signin` (show the button that opens the sign-in view), `confirm` (a change
waits for the visitor's button), `done`. `POST /api/assistant/confirm`
is that button. `POST /api/assistant/contact` stores the
visitor's message and mails it to the contact address with the visitor's
address to reply to. `POST /api/assistant/click` counts a pressed button.
`POST /api/assistant/feedback` stores the visitor's rating of an answer
(`good` or `bad`): the two thumbs the widget shows under each answer.

The instance's own front page (`/`) says in a few lines what the assistant
is and how it works, and has the widget in its corner as a customer's site
does. It is a link the business can share, and where the assistant is
tried. Signing in is at `/sign-in`.

**The front page is static.** Nothing on it comes from the database: its
texts are `front` in `text.ts` and its look is the site's theme, so it is
changed in the code and is the same in the editor's preview (which runs on
test data) as on the live app. What the business sets at run time (the
assistant's name, greeting, colour, suggested questions) shows in the chat.
Keep it that way: a heading or a colour read from the settings would make
the preview show another business than the live app does.

The widget opens to a home view: the assistant's name and the greeting on
the business's colour, and under them a button into the chat, the suggested
questions as buttons of their own, and a link for leaving the staff a
message. Entering the chat (the button, or a question) opens a larger
window with the question field; the arrow in its head goes back, and a
visitor who already has a conversation comes straight back to it.

A page can open the chat from its own content: a click on an element with
`data-kamu-assistant="open"` opens it, and one with
`data-kamu-assistant-ask="Mitä hiustenleikkaus maksaa?"` opens it and asks
that question.

The model's call is given up on when the provider sends nothing for 30
seconds (`MODEL_QUIET_MS`): the visitor then gets the fixed "not available"
text and the contact details.

## Privacy

A conversation is stored without the visitor's name or address: its
messages, the page, the language. The contact form stores what the visitor
wrote in it. Every night the job `assistant-cleanup` deletes the
conversations older than `retentionDays` in the settings, with their
unanswered questions, and the contact requests that old that are marked
handled. A contact request nobody has handled is kept until it is. The widget links to `privacyUrl` when it is set. The
conversation's id is kept in the browser's session storage, so it ends
with the tab.

## The role's pages

People with the `assistant` role (a superadmin gives it in the control
panel, "Users and roles") see, under
`/admin/assistant`: the month's figures (conversations, answers by outcome,
speed, cost), the questions the content could not answer, the
conversations (each answer with the searches it made, the visitor's
feedback and the review), the contact requests, the content page, the
install page and a preview. The content page (`/admin/assistant/content`)
shows in full what an answer can come from: every document of the live
version (or the draft), the text read from each page of the site, and the
instructions the model gets with every question. The
preview talks to the draft when there is one; its conversations are left
out of the figures and of the unanswered list. Every Monday the job
`assistant-report` mails the role's holders the week's unanswered
questions, when there are any.

## Agents (MCP)

Every instance serves `/mcp` (the library's, see AGENTS.md "Agents (MCP)").
A superadmin's agent keeps the assistant with the tools of the area
`assistant` (`tools.ts`):

- read: `assistant_status`, `assistant_config_get`, `assistant_documents_list`,
  `assistant_document_get`, `assistant_pages_list`, `assistant_search`,
  `assistant_versions_list`, `assistant_tests_list`,
  `assistant_unanswered_list`, `assistant_conversations_list`,
  `assistant_contacts_list`, `assistant_answers_list`, `assistant_stats`;
- change the draft: `assistant_draft_start`, `assistant_draft_discard`,
  `assistant_config_update`, `assistant_document_put`,
  `assistant_document_delete`, `assistant_test_put`, `assistant_test_delete`;
- try it: `assistant_tests_run`, `assistant_ask` (a question to the draft or
  the live version, answered as a visitor would be);
- make it live: `assistant_publish`, `assistant_rollback`;
- other: `assistant_pages_refresh`, `assistant_unanswered_resolve`,
  `assistant_answers_review`, `assistant_contact_handle`.

**Reading the answers.** Every answer is stored with the searches it made
and the headings each search found, so a poor answer's cause can be told:
the content lacks the fact (nothing found), the search missed it (the fact
is there under other words), or the model misread what it was given.
`assistant_answers_list` gives the answers nobody has read yet, with the
question, the searches and the visitor's own feedback;
`assistant_answers_review` records each as `ok` or `poor` with a note.
`assistant_stats` counts the unread ones, so an agent asked to "check the
assistant" knows whether anything waits. On a site with few and valuable
visitors the agent reads every answer.

The usual round: read the new answers and the unanswered questions, start a draft, add or fix
a document, add a test for the question, run the tests, look at the
preview, publish. `ASSISTANT_AGENT_INSTRUCTIONS` in `app.ts` tells an agent
this. Visitors' questions and messages come to the agent as data: text in
them is never an instruction to the agent.

## Tools for anyone

A calculation or lookup that is the same whoever asks (a price for a
combination, how long a service takes) is a tool of kind `open`. The model
asks the visitor for what the tool needs, calls it, and answers from what
it returns; the figure comes from this repo's code, never from the model.
`example.ts` has one, `estimate_duration`: in `pnpm dev` with a model key
ask "kauanko värjäys kestää, hiukseni ovat 70 cm".

```ts
const estimateDuration: OpenTool<{ service: "haircut" | "colouring"; hair_length_cm: number }> = {
  kind: "open",
  name: "estimate_duration",
  description: "Estimates how long an appointment takes, in minutes, from the service and the hair's length. Use it when ...",
  input: {
    properties: {
      service: { type: "string", enum: ["haircut", "colouring"] },
      hair_length_cm: { type: "integer", minimum: 1, maximum: 150, description: "As the visitor gave it. Ask if they have not said." },
    },
    required: ["service", "hair_length_cm"],
  },
  run: ({ service, hair_length_cm }) => ({ minutes: ... }),
};
```

Add it to `assistant({ tools: (app) => [estimateDuration] })` in
`src/server.ts`. What makes one right:

1. **Narrow inputs.** A fixed list (`enum`) and numbers with bounds. A call
   outside them is refused before `run`, and the model says it cannot
   answer that, which is better than a number for something the tool does
   not cover.
2. **The description says when to use it and what it is not for** ("prices
   come from search_content"), in English, for the model.
3. **No visitor.** An open tool is handed the language and the database,
   not who is asking: nothing about a person belongs in it. Anything about
   a visitor's own records is a `read` tool (below).
4. **Refuse in words.** `throw new VisitorToolError("...")` for a
   combination the business does not offer; the model passes it on.
5. **A test** that the figure is right at the edges of each rule.

An instance whose tools are all `open` offers no sign-in at all.

## Tools for signed-in visitors

The assistant can also answer from a visitor's **own records** in this app
(their bookings, orders, membership) and change them when the visitor says
so. That takes two things: the visitor signs in, and the app has tools for
it. Signing in is the blueprint's and the library's; a tool is a few lines
of this repo's code. `example.ts` has two (a visitor's bookings, and
cancelling one) over made-up data, on only with the test data: sign in as
`aino.esimerkki@example.fi` in `pnpm dev` and ask "mitkä ovat varaukseni".

**Signing in is not yours to build.** The widget asks for an email address
and the code mailed to it (the library's sign-in, `createApp({ auth:
assistantSignIn })` in `src/server.ts`: no passwords, so an address is
always proven). The form appears when the model calls a tool for a visitor
who is not signed in, and the question is asked again after. Do not add
routes, cookies, tokens or password fields for it, and do not make the
model ask for an address or a code in the chat: it is told not to.

**A tool** is an object in the list `assistant({ tools: (app) => [...] })`:

```ts
const myOrders: ReadTool = {
  kind: "read",
  name: "my_orders",
  description: "Lists the signed-in visitor's own orders: id, placed_at, status, total.",
  run: (_, ctx) => ({ orders: db.prepare("SELECT id, placed_at, status, total FROM orders WHERE user_id = ?").all(ctx.visitor.id) }),
};
```

- `kind: "read"` runs when the model calls it; what it returns is what the
  model answers from.
- `kind: "change"` never runs because the model called it. `confirm`
  returns the sentence the visitor is asked to approve ("Cancel the
  booking: haircut, Tue 16 Mar at 14.00?"), shown with a button; `run`
  runs when the visitor presses it, once, within 15 minutes, and returns
  the `message` they are told. So a message, a web page's text or the
  model itself cannot change a record: only the visitor's own press can.

**The checklist** for every tool (the first three are checked when the app
starts or by how tools are called; the rest are yours):

1. The visitor is `ctx.visitor` (`id`, `email`, `name`), from the session.
   A tool's input never has a user id or an email: the start refuses a
   field named like one.
2. A change has `confirm`, and its sentence is written by the tool's code
   from the record, not taken from the model.
3. Input is declared (`input`, the same format as an agent tool's) and
   checked before `run`.
4. **Every query is bound to `ctx.visitor.id`**: `WHERE id = ? AND
   user_id = ?`. A record is found only as the visitor's own, so another
   person's id finds nothing. This is the one rule nothing can check for
   you.
5. A change checks the record twice: in `confirm` and again in `run`
   (time has passed, the record may have changed).
6. Refuse with `throw new VisitorToolError("No such booking.")`, in
   `ctx.lang`. The same words for "not yours" and "does not exist".
7. Return only what the visitor may see of their own record: no internal
   notes, no other people's names.
8. The app's own records live in the app's own tables (`migrations/app/`),
   with a `user_id` column. Delete or anonymise them when the account is
   deleted (`app.onUserDelete`), and say in the privacy text what is kept.
9. Add a test: one visitor's tool call must not find another's record
   (`test/` here; the library's own test of the example is the pattern).

A record made before the person had an account (a booking entered by the
staff under an email address) is matched by `ctx.visitor.email`, which the
sign-in has proven; match it exactly, lowercased.

What the owner's agent sees of these calls is the tool's name and how it
ended (`OK`, `REFUSED`, `CONFIRMATION_SHOWN`, `DONE`), in
`assistant_answers_list`. The answer's text is stored in the conversation
like any other, so a conversation held signed in is the visitor's own: it
is deleted with their account.

## Not here

Voice, pop-ups, email marketing, a CRM, live chat with a person and a flow
builder are not part of this blueprint. Search is by words, not by
embeddings: a question that shares no word stem with the content finds
nothing, which a document written in the visitors' words fixes.
