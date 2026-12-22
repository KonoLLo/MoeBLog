-- Shared revision for public blog edge caches; safe for runtime-upgraded databases.
INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES ('_blog_revision', 'initial', 0);
