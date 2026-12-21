-- 用户导入的音乐源插件脚本与登录配置。仅保存用户主动导入的数据，不预置任何内置源。
CREATE TABLE IF NOT EXISTS music_source_data (
  id TEXT PRIMARY KEY,
  script TEXT,
  login TEXT
);
