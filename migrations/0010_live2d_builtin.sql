-- Live2D 改为内置运行时与默认 DeepSeek 模型：移除旧脚本目录字段，并清理旧圣嘉然模型地址。
-- 本仓库 jsDelivr 地址到站内路径的迁移由 /api/site-config 读取时自动完成并回写数据库。
DELETE FROM site_config WHERE key = 'live2d_base';
UPDATE site_config
SET value = '', updated_at = CAST(strftime('%s', 'now') AS INTEGER)
WHERE key = 'live2d_model'
  AND (
    value LIKE '%dom.hidekk.cn%'
    OR lower(value) LIKE '%/live2d/diana/%'
    OR lower(value) LIKE '%/live2d/ava/%'
  );
