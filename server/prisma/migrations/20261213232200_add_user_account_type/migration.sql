CREATE TYPE "AccountType" AS ENUM ('LANDLORD', 'TENANT');

ALTER TABLE "User"
ADD COLUMN "accountType" "AccountType" NOT NULL DEFAULT 'TENANT';

UPDATE "User"
SET "accountType" = 'LANDLORD'
WHERE "id" IN (
  SELECT "ownerId"
  FROM "Listing"
);
