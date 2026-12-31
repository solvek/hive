-- Statuses that mean finished; until now only the last one did.
alter table statuses add column final boolean not null default false;

update statuses s set final = true
where s.position > 0
  and s.position = (select max(x.position) from statuses x where x.project_id = s.project_id);
