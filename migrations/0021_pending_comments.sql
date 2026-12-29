-- 仅待审评论进入索引，支持待审总数与按时间倒序分页。
CREATE INDEX IF NOT EXISTS idx_comments_pending
  ON comments(created_at DESC, id DESC, post_id) WHERE approved = 0;
