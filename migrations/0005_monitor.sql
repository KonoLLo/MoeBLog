-- 服务器监控：节点和上报记录
CREATE TABLE monitor_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  -- 探针上报时带的密钥，节点靠它认领自己
  token TEXT NOT NULL UNIQUE,
  note TEXT,
  last_seen INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE monitor_records (
  node_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  cpu REAL,
  load1 REAL,
  load5 REAL,
  load15 REAL,
  mem_used INTEGER,
  mem_total INTEGER,
  swap_used INTEGER,
  swap_total INTEGER,
  disk_used INTEGER,
  disk_total INTEGER,
  net_in INTEGER,
  net_out INTEGER,
  uptime INTEGER,
  PRIMARY KEY (node_id, ts)
);

CREATE INDEX idx_monitor_records_node_ts ON monitor_records(node_id, ts DESC);
