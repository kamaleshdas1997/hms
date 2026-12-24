/** Page scripts never need the login, so they cannot read it. */
export const LOGIN_COOKIE = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
} as const;
