-- 酒馆地址改为后台运行时配置（存 site_config，默认空：不显示入口也不嵌入 iframe）。
INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES
  ('tavern_url', '', 0);
