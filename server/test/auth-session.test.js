import "dotenv/config";
import assert from "node:assert/strict";
import test, { after } from "node:test";
import jwt from "jsonwebtoken";

process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

const [{ prisma }, { ACCESS_TOKEN_COOKIE_MAX_AGE_MS, ACCESS_TOKEN_LIFETIME_SECONDS, signAccessToken, signRefreshToken }] =
  await Promise.all([
    import("../src/db.js"),
    import("../src/auth.js")
  ]);

after(async () => {
  await prisma.$disconnect();
});

test("access tokens last 10 minutes while refresh tokens remain valid for 7 days", () => {
  const user = { id: "session-test-user" };
  const accessToken = jwt.verify(signAccessToken(user), process.env.JWT_ACCESS_SECRET);
  const refreshToken = jwt.verify(signRefreshToken(user), process.env.JWT_REFRESH_SECRET);

  assert.equal(ACCESS_TOKEN_LIFETIME_SECONDS, 10 * 60);
  assert.equal(ACCESS_TOKEN_COOKIE_MAX_AGE_MS, 10 * 60 * 1000);
  assert.equal(accessToken.exp - accessToken.iat, 10 * 60);
  assert.equal(refreshToken.exp - refreshToken.iat, 7 * 24 * 60 * 60);
});
