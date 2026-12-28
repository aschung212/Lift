-- Keep the bodyweight captured on a set (#1569).
--
-- For a pull-up or a dip, `weight` is only what was added. The lifter's own
-- weight at the time lived on the device that logged the set, so on any other
-- device the set read "0 lbs" and counted no volume. In lbs, like `weight`.
-- Null means none was recorded, which is every set of an ordinary exercise.
-- Nothing is backfilled here: only the devices know the values, and each sends
-- the ones it holds on its next sync.

alter table sets add column if not exists bodyweight real;
