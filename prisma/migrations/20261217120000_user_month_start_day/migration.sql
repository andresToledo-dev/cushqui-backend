-- Day of the month when the user's month starts (payday). 1 = calendar months, as before.
-- Up to 28 so the day exists in every month.
ALTER TABLE "users" ADD COLUMN "monthStartDay" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "users" ADD CONSTRAINT "users_monthStartDay_check" CHECK ("monthStartDay" BETWEEN 1 AND 28);
