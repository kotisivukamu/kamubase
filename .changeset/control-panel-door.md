---
"@kamubase/core": minor
---

### New

- The control panel's sign-in (`/_/` signed out) is built like the front door, on a background of its own (layout `panel`: a cooler, darker drafting grid, the lock mark and "Hallintapaneeli" above the card) so it is never taken for the audience's door. Two tabs (Basecoat's, by keyboard too): "Linkki tai koodi" and "Salasana". The two-step sign-in step (`/_/two-factor`) has the same look.
- The control panel's sign-in mail carries a six-digit code next to the link (Better Auth's email-otp plugin, as on the users' door: hashed, valid 5 minutes, 3 tries per code, used once). The door then asks for it in six boxes (paste-proof, kept over a reload and back/forward), for when the link would open in another browser. A sign-in by the link or the code spends every link and code still out to that address. `POST /_/auth/sign-in/email-otp` answers every refusal alike (400 `INVALID_OTP`), member or not, and has its own limits (`control panel sign-in code` per address, durable; `control panel sign-in code request` per client). Two-step sign-in still follows every path; the audit says `code`. A confirmation link (`/_/reauth`) is mailed without a code.
- A wrong password on the control panel's door says that the address or the password is not right.
