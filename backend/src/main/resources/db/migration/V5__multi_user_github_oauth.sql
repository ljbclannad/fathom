-- Fathom Multi-User & GitHub OAuth Schema
-- Introduces users table and upgrades user_notes to per-user isolation

CREATE TABLE IF NOT EXISTS users (
    id           BIGSERIAL PRIMARY KEY,
    github_id    VARCHAR(64) UNIQUE,
    username     VARCHAR(128) UNIQUE NOT NULL,
    display_name VARCHAR(255),
    avatar_url   TEXT,
    role         VARCHAR(32) NOT NULL DEFAULT 'USER',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed built-in local admin owner account
INSERT INTO users (username, display_name, role)
VALUES ('admin', 'Admin', 'ADMIN')
ON CONFLICT (username) DO NOTHING;

-- Upgrade user_notes to support per-user isolated bookmarks, read state, and notes
ALTER TABLE user_notes
    ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES users(id) ON DELETE CASCADE;

UPDATE user_notes
SET user_id = (SELECT id FROM users WHERE username = 'admin')
WHERE user_id IS NULL;

ALTER TABLE user_notes
    ALTER COLUMN user_id SET NOT NULL;

-- Drop legacy single-column UNIQUE constraint on item_id cleanly and add composite (user_id, item_id)
DO $$
DECLARE
    c_name TEXT;
BEGIN
    FOR c_name IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE rel.relname = 'user_notes'
          AND nsp.nspname = current_schema()
          AND con.contype = 'u'
          AND array_length(con.conkey, 1) = 1
          AND EXISTS (
              SELECT 1
              FROM pg_attribute att
              WHERE att.attrelid = rel.oid
                AND att.attnum = con.conkey[1]
                AND att.attname = 'item_id'
          )
    LOOP
        EXECUTE format('ALTER TABLE user_notes DROP CONSTRAINT %I', c_name);
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
        WHERE rel.relname = 'user_notes'
          AND nsp.nspname = current_schema()
          AND con.conname = 'uq_user_notes_user_item'
    ) THEN
        ALTER TABLE user_notes
            ADD CONSTRAINT uq_user_notes_user_item UNIQUE (user_id, item_id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_notes_user_bookmarked ON user_notes (user_id, is_bookmarked);
CREATE INDEX IF NOT EXISTS idx_user_notes_user_is_read ON user_notes (user_id, is_read);
