-- S10 jobs M2, data: the job_runs table and its index (module jobs, R10).
CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY,
  job TEXT NOT NULL,
  game TEXT,
  trigger TEXT NOT NULL,
  pid INTEGER,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  exit_code INTEGER,
  stopped_by TEXT,
  error TEXT,
  progress_n INTEGER,
  progress_m INTEGER,
  log_tail TEXT NOT NULL
) STRICT;

CREATE INDEX job_runs_job_id ON job_runs (job, id);
