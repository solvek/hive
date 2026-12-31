-- Domain tables. The Better Auth tables and the foreign keys to "user" come in later migrations (task T02).

create table projects (
  id bigint generated always as identity primary key,
  owner_id text not null,
  key text not null unique check (key ~ '^[a-z0-9]{1,6}$'),
  name text not null check (name <> ''),
  paused boolean not null default false,
  created_at timestamptz not null default now()
);
create index projects_owner on projects (owner_id);

create table statuses (
  project_id bigint not null references projects on delete cascade,
  position smallint not null check (position >= 0),
  name text not null check (name <> ''),
  primary key (project_id, position),
  unique (project_id, name)
);

create table chapters (
  id bigint generated always as identity primary key,
  project_id bigint not null references projects on delete cascade,
  key text not null check (key ~ '^[a-z0-9]{1,6}$'),
  name text not null check (name <> ''),
  priority smallint not null default 1 check (priority between 0 and 2),
  page_count integer not null check (page_count between 1 and 100000),
  unique (project_id, key)
);

-- One row per range of pages taken into work. Deleting the row frees its pages.
create table batches (
  id bigint generated always as identity primary key,
  chapter_id bigint not null references chapters on delete cascade,
  user_id text not null,
  ref text not null,
  session_name text not null default '',
  harness text not null default '',
  version text not null default '',
  session_attrs jsonb not null default '{}',
  expires_at timestamptz not null
);
create index batches_expiry on batches (expires_at);
create index batches_ref on batches (chapter_id, ref);

create table pages (
  chapter_id bigint not null references chapters on delete cascade,
  number integer not null check (number > 0),
  status smallint not null default 0 check (status >= 0),
  batch_id bigint references batches on delete set null,
  primary key (chapter_id, number)
);
create index pages_status on pages (chapter_id, status);
create index pages_batch on pages (batch_id) where batch_id is not null;

-- chapter_id null: attribute of the project; page null: of the project or chapter.
create table attributes (
  project_id bigint not null references projects on delete cascade,
  chapter_id bigint references chapters on delete cascade,
  page integer check (page > 0),
  name text not null check (name <> ''),
  value text not null,
  unique nulls not distinct (project_id, chapter_id, page, name),
  check (page is null or chapter_id is not null)
);
