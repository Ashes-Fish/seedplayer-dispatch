CREATE TABLE IF NOT EXISTS guests(
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 phone TEXT UNIQUE,
 wx TEXT UNIQUE,
 sources INTEGER NOT NULL,
 entered TEXT,
 operator TEXT,
 review TEXT,
 version INTEGER NOT NULL DEFAULT 0,
 editor TEXT,
 linked TEXT REFERENCES guests(id),
 CHECK(review IS NOT NULL OR phone IS NOT NULL OR wx IS NOT NULL),
 CHECK(review IS NULL OR entered IS NULL)
);
CREATE TRIGGER IF NOT EXISTS link_review BEFORE UPDATE OF linked ON guests
WHEN NEW.linked IS NOT NULL
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM guests WHERE id=NEW.linked AND review IS NULL
   AND (phone IS NULL OR OLD.phone IS NULL OR phone=OLD.phone)
   AND (wx IS NULL OR OLD.wx IS NULL OR wx=OLD.wx))
   THEN RAISE(ABORT,'contact conflict') END;
END;
CREATE TRIGGER IF NOT EXISTS merge_review AFTER UPDATE OF linked ON guests
WHEN NEW.linked IS NOT NULL
BEGIN
 UPDATE guests SET sources=sources|OLD.sources, phone=coalesce(phone,OLD.phone),
   wx=coalesce(wx,OLD.wx),version=version+1,editor=NEW.editor WHERE id=NEW.linked;
END;
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, role TEXT, operator TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS attempts(bucket TEXT PRIMARY KEY, n INTEGER);
CREATE TABLE IF NOT EXISTS history(id TEXT, entered TEXT, operator TEXT, undone_by TEXT, undone_at TEXT);
CREATE TRIGGER IF NOT EXISTS undo_log AFTER UPDATE OF entered ON guests
WHEN OLD.entered IS NOT NULL AND NEW.entered IS NULL
BEGIN
 INSERT INTO history VALUES(OLD.id,OLD.entered,OLD.operator,NEW.operator,datetime('now'));
END;
