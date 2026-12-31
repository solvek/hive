-- A deleted user takes their projects and claimed pages' batches with them.
alter table projects add foreign key (owner_id) references "user" (id) on delete cascade;
alter table batches add foreign key (user_id) references "user" (id) on delete cascade;
