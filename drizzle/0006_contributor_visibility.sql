ALTER TABLE profiles ADD COLUMN contributor_visibility TEXT CHECK (contributor_visibility IN ('anonymous', 'named'));
