-- When a batch was taken. Its last keep needs no column: it is expires_at less the hour a batch lives.
alter table batches add column claimed_at timestamptz;
-- For batches that are out now only the last claim or keep is known.
update batches set claimed_at = expires_at - interval '60 minutes';
alter table batches alter column claimed_at set default now(), alter column claimed_at set not null;
