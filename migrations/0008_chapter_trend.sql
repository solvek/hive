-- The pages of each chapter by status, one row for each half hour in which that changed: the chart of
-- the last day. A half hour without a row kept the values of the row before it.
create table chapter_trend (
  chapter_id bigint not null references chapters on delete cascade,
  slot timestamptz not null, -- the start of the half hour
  counts integer[] not null, -- pages by status position
  primary key (chapter_id, slot)
);

-- The chart of an existing chapter starts from its present state.
insert into chapter_trend (chapter_id, slot, counts)
select c.id, date_bin('30 minutes', now(), timestamptz '2000-01-01 00:00:00+00'),
  array(
    select count(p.number)::int
    from statuses s left join pages p on p.chapter_id = c.id and p.status = s.position
    where s.project_id = c.project_id
    group by s.position order by s.position
  )
from chapters c;
