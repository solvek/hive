-- Batches that ended, so the owner sees what became of them. Only the latest of each owner are kept.
alter table batches add column claimed_statuses jsonb; -- [{"name", "pages"}] when taken; null for older ones

create table batch_history (
  id bigint primary key, -- the number of the batch
  project_id bigint not null references projects on delete cascade,
  chapter_id bigint not null references chapters on delete cascade,
  user_id text not null,
  ref text not null,
  session_name text not null,
  harness text not null,
  version text not null,
  session_attrs jsonb not null,
  pages text not null, -- ranges such as "1-8,12"
  statuses_before jsonb,
  statuses_after jsonb not null,
  claimed_at timestamptz not null,
  kept_at timestamptz not null,
  ended_at timestamptz not null,
  outcome text not null check (outcome in ('done', 'rejected', 'expired')),
  reason text
);
create index batch_history_project on batch_history (project_id, ended_at desc);
create index batch_history_chapter on batch_history (chapter_id);
