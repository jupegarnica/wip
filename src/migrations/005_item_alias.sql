-- wip schema v5: an optional display alias for an item. Additive: no row of another table changes.
-- The alias is not unique and never replaces `id` as the key.

ALTER TABLE items ADD COLUMN alias TEXT;
