-- Find a character on the sitemap's stored list (apply after 0017). A crawler
-- may have a character fetched from Battle.net only when it is on the list,
-- so every character page a crawler opens looks it up. Without this index each
-- lookup reads the whole list (5,000 rows); the list is rebuilt once a day, so
-- the index costs little to keep. The site works without it, only slower.
CREATE UNIQUE INDEX "idx_sitemap_characters_character" ON "sitemap_characters" USING btree ("region","realm","name");