-- a page's document no longer says how its gift form opens: every page starts on a one-time gift
-- where it takes one, with the dedication closed. the page rule refuses a key it does not name, so
-- the old one goes.
UPDATE `page` SET `content` = json_remove(`content`, '$.switches') WHERE json_type(`content`, '$.switches') IS NOT NULL;
