-- 源配置（请求头/Cookie/Token/账号密码）。敏感字段只保存在服务端，接口只返回是否已配置。
-- comic_sources 的 account/password 历史版本由 ensureSchema 补过列，这里不重复添加，避免老库报 duplicate column。
ALTER TABLE comic_sources ADD COLUMN headers TEXT;
ALTER TABLE comic_sources ADD COLUMN cookie TEXT;
ALTER TABLE comic_sources ADD COLUMN token TEXT;

ALTER TABLE book_sources ADD COLUMN headers TEXT;
ALTER TABLE book_sources ADD COLUMN cookie TEXT;
ALTER TABLE book_sources ADD COLUMN token TEXT;
ALTER TABLE book_sources ADD COLUMN account TEXT;
ALTER TABLE book_sources ADD COLUMN password TEXT;
