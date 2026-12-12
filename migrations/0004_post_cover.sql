-- 文章封面。留空时列表页回退到正文里的第一张图
ALTER TABLE posts ADD COLUMN cover TEXT;
