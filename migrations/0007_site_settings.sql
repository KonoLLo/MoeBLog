-- 第二批站点设置默认值：导航菜单、首页文案/轮播、统计与自定义代码、站点验证、维护模式。
-- 读取侧仍有代码默认值兜底，这里补齐初始行让后台配置列表与全新库保持一致。
INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES
  ('nav_menu', '', 0),
  ('hero_title', '', 0),
  ('hero_subtitle', '', 0),
  ('hero_primary_text', '', 0),
  ('hero_primary_url', '', 0),
  ('hero_secondary_text', '', 0),
  ('hero_secondary_url', '', 0),
  ('hero_carousel_seconds', '6.5', 0),
  ('analytics_enabled', 'true', 0),
  ('analytics_head', '', 0),
  ('analytics_body', '', 0),
  ('custom_code_enabled', 'true', 0),
  ('custom_css', '', 0),
  ('custom_js', '', 0),
  ('site_verify_google', '', 0),
  ('site_verify_bing', '', 0),
  ('site_verify_baidu', '', 0),
  ('maintenance_enabled', 'false', 0),
  ('maintenance_title', '站点维护中', 0),
  ('maintenance_message', '站点正在维护升级，请稍后再来。', 0);
