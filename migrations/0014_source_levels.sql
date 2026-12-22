-- 源分级：video_sites / comic_sources / book_sources 各增加
-- is_special INTEGER NOT NULL DEFAULT 0。
-- D1 SQLite 的 ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，Worker 可能已自动补列。
-- 由 src/lib/schema.ts v4 检查 pragma_table_info 后在同一事务中安全补列并标记完成；
-- 手动 migration 只将尚未升级的结构标记为待复核，绝不重复 ALTER 或假设列已存在。
UPDATE site_config SET updated_at = 0 WHERE key = '_schema_version' AND value <> '4';
