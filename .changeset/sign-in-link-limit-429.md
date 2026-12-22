---
"@kamubase/core": patch
---

Asking for a sign-in link to an address that already got its limit (3 in 15 minutes, 5 on the control panel) now answers 429 with Retry-After, and the sign-in page says when to try again ("Yritä uudelleen 12 minuutin kuluttua."), instead of answering as if a link was sent. Only requests that went through count: a refused one (such as a malformed body) no longer uses up the address's links.
