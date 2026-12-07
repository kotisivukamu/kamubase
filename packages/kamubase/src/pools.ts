// The two kinds of signed-in people, as types that cannot stand in for each
// other. Each carries a brand only its own pool's lookup can produce (the
// library casts once, where it reads the session), and a `pool` tag that
// says the same at run time.
//
// App code only ever holds a `User`: the audience, and the role-holders who
// do the app's daily work (moderators, teachers, editors) are users with a
// role. A `Superadmin` exists inside the library, for the control plane at
// /_/, and is never handed to app code.

declare const userBrand: unique symbol;
declare const superadminBrand: unique symbol;

/** A user account (a commenter, a student, a moderator): `app.getUser` / `app.requireUser` / `app.requireRole`. */
export interface User {
  readonly pool: "users";
  readonly [userBrand]: true;
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** True once an emailed link was opened from the address; a password sign-up never verifies it. Roles need it. */
  readonly emailVerified: boolean;
}

/** Someone who may open the control plane. Never a user account, never in app code. */
export interface Superadmin {
  readonly pool: "superadmin";
  readonly [superadminBrand]: true;
  /** The superadmin account's id. Unrelated to any `user.id`, also for the same address. */
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** When this session was made. */
  readonly signedInAt: Date;
}
