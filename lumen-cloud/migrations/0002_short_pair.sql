-- Only one trusted invitation can be active, as in the original pair table.
CREATE TABLE IF NOT EXISTS short_pair (
  slot INTEGER PRIMARY KEY CHECK (slot=1),
  proof TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 5,
  public_key TEXT,
  client TEXT,
  sealed TEXT
);
