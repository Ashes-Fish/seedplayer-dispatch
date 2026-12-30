CREATE TABLE IF NOT EXISTS guests(
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 phone TEXT UNIQUE,
 wx TEXT UNIQUE,
 sources INTEGER NOT NULL,
 entered TEXT,
 operator TEXT,
 CHECK(phone IS NOT NULL OR wx IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, role TEXT, operator TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS attempts(bucket TEXT PRIMARY KEY, n INTEGER);
CREATE TABLE IF NOT EXISTS history(id TEXT, entered TEXT, operator TEXT, undone_by TEXT, undone_at TEXT);
CREATE TRIGGER IF NOT EXISTS undo_log AFTER UPDATE OF entered ON guests
WHEN OLD.entered IS NOT NULL AND NEW.entered IS NULL
BEGIN
 INSERT INTO history VALUES(OLD.id,OLD.entered,OLD.operator,NEW.operator,datetime('now'));
END;
