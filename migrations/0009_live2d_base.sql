-- Live2D 脚本目录改为后台运行时配置（存 site_config，默认空：回退构建变量 VITE_LIVE2D_BASE）。
INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES
  ('live2d_base', '', 0);
