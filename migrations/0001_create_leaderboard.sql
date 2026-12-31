-- Benevolence Casino Corporation: The Official Self-Worth Index™
-- Stores public player credit rankings backed by Cloudflare D1.
-- `token_hash` is a SHA-256 hex digest of the player's local edit token and is never exposed publicly.

CREATE TABLE IF NOT EXISTS leaderboard_entries (
  player_id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  screen_name TEXT NOT NULL,
  current_credits REAL NOT NULL DEFAULT 0,
  all_time_worth REAL NOT NULL DEFAULT 0,
  rewards_claimed INTEGER NOT NULL DEFAULT 0,
  hands_played INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_current
  ON leaderboard_entries (current_credits DESC, rewards_claimed DESC, all_time_worth DESC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_leaderboard_alltime
  ON leaderboard_entries (all_time_worth DESC, rewards_claimed DESC, current_credits DESC, updated_at ASC);
