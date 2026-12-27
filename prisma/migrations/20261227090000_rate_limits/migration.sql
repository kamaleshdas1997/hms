-- Counters for the rate limits, shared by every running copy of the app (#67). A row counts the requests of one caller in
-- one fixed window. The key is a hash made by the app, so no address or person is stored in the clear.
CREATE TABLE "hms"."rate_limits" (
    "key" TEXT NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key","window_start")
);

-- ===========================================================================
-- Everything below is written by hand.
-- ===========================================================================

-- Not hotel data: nobody reads or writes it directly. The function below runs as its owner.
alter table hms.rate_limits enable row level security;
revoke all on hms.rate_limits from public;

-- Counts one request. Returns 0 when it is allowed, otherwise the seconds until the window ends. A window is
-- `window_secs` long and starts on a multiple of it, so every copy of the app agrees where it begins.
create function hms.rate_limit_take(caller text, max_requests int, window_secs int, at timestamptz default now())
  returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  started timestamptz := to_timestamp(floor(extract(epoch from at) / window_secs) * window_secs);
  seen int;
begin
  if max_requests < 1 or window_secs < 1 then raise exception 'rate limit needs positive numbers'; end if;
  insert into hms.rate_limits as r (key, window_start, count) values (caller, started, 1)
    on conflict (key, window_start) do update set count = r.count + 1
    returning count into seen;
  -- Old windows are erased now and then, by whichever request comes along.
  if random() < 0.02 then delete from hms.rate_limits where window_start < at - interval '1 day'; end if;
  if seen <= max_requests then return 0; end if;
  return greatest(1, ceil(extract(epoch from (started + make_interval(secs => window_secs) - at)))::int);
end $$;

revoke all on function hms.rate_limit_take(text, int, int, timestamptz) from public;
grant execute on function hms.rate_limit_take(text, int, int, timestamptz) to hms_app;
