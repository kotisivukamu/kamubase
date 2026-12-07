// The package entry. The library is re-exported so a customer repo depends on
// @kamubase/comments alone and its routes share this package's single copy of
// @kamubase/core (an HTTPException from a second copy would not be recognised).
export * from "@kamubase/core";
export { createTalk, type Talk, type TalkOptions } from "./app.ts";
