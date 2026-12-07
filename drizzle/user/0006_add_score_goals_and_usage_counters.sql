-- Saved Mythic+ score goals, weekly progress rows, and anonymous usage counters.
CREATE TABLE IF NOT EXISTS score_goals (
	id SERIAL PRIMARY KEY,
	"userId" TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	region VARCHAR(4) NOT NULL,
	realm TEXT NOT NULL,
	character_name TEXT NOT NULL,
	class_name TEXT,
	target_score INTEGER NOT NULL,
	start_score REAL NOT NULL,
	current_score REAL NOT NULL,
	score_color TEXT,
	last_checked_at TIMESTAMP NOT NULL DEFAULT now(),
	achieved_at TIMESTAMP,
	created_at TIMESTAMP NOT NULL DEFAULT now(),
	updated_at TIMESTAMP NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_score_goals_user ON score_goals ("userId");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_score_goals_unique ON score_goals ("userId", region, realm, character_name);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS score_goal_weeks (
	id SERIAL PRIMARY KEY,
	goal_id INTEGER NOT NULL REFERENCES score_goals(id) ON DELETE CASCADE,
	week_start TIMESTAMP NOT NULL,
	baseline_score REAL NOT NULL,
	baseline_at TIMESTAMP NOT NULL,
	end_score REAL NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_score_goal_weeks_unique ON score_goal_weeks (goal_id, week_start);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS analytics_daily (
	day DATE NOT NULL,
	event TEXT NOT NULL,
	path TEXT NOT NULL,
	label TEXT NOT NULL DEFAULT '',
	count INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (day, event, path, label)
);
