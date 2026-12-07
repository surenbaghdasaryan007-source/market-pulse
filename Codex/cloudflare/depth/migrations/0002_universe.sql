CREATE TABLE IF NOT EXISTS universe_depth (
  venue TEXT NOT NULL,
  product TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  observed INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (venue, product, bucket)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS universe_cursor (
  name TEXT PRIMARY KEY,
  venue_index INTEGER NOT NULL,
  product TEXT NOT NULL,
  slot INTEGER NOT NULL,
  round INTEGER NOT NULL,
  done INTEGER NOT NULL
) WITHOUT ROWID;
