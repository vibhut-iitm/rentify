import "dotenv/config";
import assert from "node:assert/strict";
import test, { after } from "node:test";
import jwt from "jsonwebtoken";
import request from "supertest";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

const [
  { prisma },
  { ACCESS_TOKEN_COOKIE_MAX_AGE_MS, ACCESS_TOKEN_LIFETIME_SECONDS, signAccessToken, signRefreshToken },
  { default: app }
] =
  await Promise.all([
    import("../src/db.js"),
    import("../src/auth.js"),
    import("../src/index.js")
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

test("anonymous session bootstrap returns a signed-out state", async () => {
  const response = await request(app).get("/api/auth/me").expect(200);
  assert.deepEqual(response.body, { user: null });
});

test("expired session cookies are cleared without an authorization error", async () => {
  const response = await request(app)
    .get("/api/auth/me")
    .set("Cookie", "accessToken=invalid; refreshToken=invalid")
    .expect(200);
  assert.deepEqual(response.body, { user: null });
  assert.equal(response.headers["set-cookie"].length, 2);
});

test("refresh without a valid session is an inactive session, not a server error", async () => {
  const response = await request(app).post("/api/auth/refresh").expect(200);
  assert.deepEqual(response.body, { success: false });
});
