-- 保留此历史迁移名称。外部内容源登录已删除，不再创建账号、Cookie 或 Token 字段。
-- 公开请求头 headers 由运行时 ensureSchema 按实际缺失列补齐，避免和自动建表重复 ALTER。
UPDATE site_config SET updated_at = 0 WHERE key = '_schema_version';
