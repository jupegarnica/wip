-- wip schema v6: a dedicated `unarchive` event kind, symmetric with `archive`.
-- SQLite cannot alter a CHECK constraint in place, so `events` is rebuilt: every row keeps its id, rowid and data,
-- the AUTOINCREMENT sequence carries on from the preserved ids, and the index is recreated. One-way like every
-- migration.

CREATE TABLE events_new (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT REFERENCES items(id),
  ts      TEXT NOT NULL,
  phase   TEXT,
  kind    TEXT NOT NULL CHECK (kind IN ('phase', 'wait', 'set', 'agent_start', 'agent_stop',
                                        'gate_open', 'gate_close', 'user', 'note', 'milestone',
                                        'correction', 'archive', 'unarchive', 'session')),
  actor   TEXT,
  text    TEXT,
  data    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data))
) STRICT;

INSERT INTO events_new (id, item_id, ts, phase, kind, actor, text, data)
  SELECT id, item_id, ts, phase, kind, actor, text, data FROM events;

DROP TABLE events;

ALTER TABLE events_new RENAME TO events;

CREATE INDEX events_item_ts ON events(item_id, ts);
