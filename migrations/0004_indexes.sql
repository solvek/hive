-- Deleting a chapter cascades to its attributes; reading a project or chapter takes their own ones.
create index attributes_chapter on attributes (chapter_id) where chapter_id is not null;
create index attributes_project_own on attributes (project_id) where page is null;
