-- S10 jobs M2, data: the job_state table, durable job state (module jobs, R15).
CREATE TABLE job_state (
  job TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (job, key)
) STRICT, WITHOUT ROWID;
