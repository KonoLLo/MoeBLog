-- ONLY apply to the existing DISABLED isolated lab DB after verifying its ID.
-- No changes to the browser lab, reader tables, administration or content.
CREATE TABLE IF NOT EXISTS account_login_lab (
 slot INTEGER PRIMARY KEY CHECK(slot=1), reader_session TEXT NOT NULL,
 deadline INTEGER NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('claimed','finished')),
 verified INTEGER NOT NULL CHECK(verified IN (0,1))
);
