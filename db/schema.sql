-- Email signups (spec section 11). Collect only; sending starts at about 1,000 signups.
CREATE TABLE IF NOT EXISTS signups (
  email      TEXT PRIMARY KEY,          -- lower-cased
  created_at TEXT NOT NULL,             -- ISO timestamp
  source     TEXT NOT NULL DEFAULT ''   -- page the form was on, e.g. "/" or "/incidents/x/"
);
