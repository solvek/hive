-- Verified against PostgreSQL 16 with two concurrent claims. Run inside one transaction.

-- 1. free expired pages (on delete set null)
delete from batches where expires_at < now();

-- 2. the batch row; ref is filled in step 4
insert into batches (chapter_id, user_id, ref, session_name, harness, version, session_attrs, expires_at)
values ($1, $2, '', $3, $4, $5, $6, now() + interval '60 minutes')
returning id;

-- 3. $1 chapter, $2 multirange text or null, $3 status position or null, $4 size, $5 batch id
with free as (
  select chapter_id, number from pages
  where chapter_id = $1 and batch_id is null
    and ($2::int4multirange is null or number <@ $2::int4multirange)
    and ($3::smallint is null or status = $3::smallint)
  order by number
  limit $4
  for update skip locked
)
update pages p set batch_id = $5 from free
where p.chapter_id = free.chapter_id and p.number = free.number
returning p.number;

-- 4. no rows: roll back. Otherwise:
update batches set ref = $1 where id = $2;

-- keep
update batches set expires_at = now() + interval '60 minutes' where user_id = $1 and ref = any($2) returning ref;
