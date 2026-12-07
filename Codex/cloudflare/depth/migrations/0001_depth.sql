CREATE TABLE IF NOT EXISTS depth (
  venue TEXT NOT NULL,
  product TEXT NOT NULL,
  slot INTEGER NOT NULL,
  observed INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (venue, product, slot)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS depth_slot ON depth(slot);
