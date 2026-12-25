-- Ghost Mode (additive). Also applied at runtime by lib/ghostMode.js ensureGhostSchema().
-- Advisory GO / NO-GO only — never changes score or verdict.

CREATE TABLE IF NOT EXISTS sf_ghost_request (
  request_id TEXT PRIMARY KEY,
  idea_id TEXT NOT NULL,
  idea_version INTEGER NOT NULL,
  sender_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'OPEN',
  idempotency_key TEXT
);
CREATE INDEX IF NOT EXISTS sf_ghost_request_idea_idx ON sf_ghost_request (idea_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sf_ghost_request_open_idx ON sf_ghost_request (status, expires_at);

CREATE TABLE IF NOT EXISTS sf_ghost_recipient (
  request_id TEXT NOT NULL REFERENCES sf_ghost_request(request_id) ON DELETE CASCADE,
  recipient_email TEXT NOT NULL,
  notified_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  token_hash TEXT NOT NULL UNIQUE,
  voted_at TIMESTAMPTZ,
  slack_send_key TEXT,
  remind_held_at TIMESTAMPTZ,
  PRIMARY KEY (request_id, recipient_email)
);

CREATE TABLE IF NOT EXISTS sf_ghost_vote (
  request_id TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  vote TEXT NOT NULL,
  comment TEXT NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (request_id, recipient_email),
  CONSTRAINT sf_ghost_vote_vote_chk CHECK (vote IN ('GO', 'NO-GO'))
);

CREATE OR REPLACE FUNCTION sf_ghost_vote_block_mutate() RETURNS trigger AS $f$
BEGIN
  RAISE EXCEPTION 'sf_ghost_vote is locked: votes cannot be updated or deleted.';
END;
$f$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS sf_ghost_vote_no_upd ON sf_ghost_vote;
DROP TRIGGER IF EXISTS sf_ghost_vote_no_del ON sf_ghost_vote;
CREATE TRIGGER sf_ghost_vote_no_upd BEFORE UPDATE ON sf_ghost_vote
  FOR EACH ROW EXECUTE FUNCTION sf_ghost_vote_block_mutate();
CREATE TRIGGER sf_ghost_vote_no_del BEFORE DELETE ON sf_ghost_vote
  FOR EACH ROW EXECUTE FUNCTION sf_ghost_vote_block_mutate();

-- Best-effort when the login role is not the table owner:
-- REVOKE UPDATE, DELETE ON TABLE sf_ghost_vote FROM CURRENT_USER;
