ALTER TABLE "User" ADD COLUMN "username" TEXT;

WITH numbered_users AS (
  SELECT "id", row_number() OVER (ORDER BY "id") AS number
  FROM "User"
)
UPDATE "User"
SET "username" = 'member_' || numbered_users.number
FROM numbered_users
WHERE "User"."id" = numbered_users."id";

ALTER TABLE "User" ALTER COLUMN "username" SET NOT NULL;

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
