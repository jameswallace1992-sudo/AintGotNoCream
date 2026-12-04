create table public.events (
  code text primary key check (code ~ '^[A-F0-9]{10}$'),
  password_hash text not null,
  revision integer not null default 0,
  details jsonb not null,
  confirmed_id uuid,
  last_activity_at timestamptz not null default now(),
  deleting_at timestamptz
);
create index events_activity on public.events (last_activity_at);

create table public.people (
  event_code text references public.events on delete cascade,
  id uuid,
  position integer not null,
  name text not null,
  attending text not null check (attending in ('pending', 'yes', 'no')),
  primary key (event_code, id)
);
create unique index people_name on public.people (event_code, lower(name));

create table public.proposed_dates (
  event_code text references public.events on delete cascade,
  id uuid,
  position integer not null,
  starts_at timestamptz not null,
  primary key (event_code, id),
  unique (event_code, starts_at)
);
alter table public.events add constraint event_confirmed_date
  foreign key (code, confirmed_id) references public.proposed_dates (event_code, id)
  deferrable initially deferred;

create table public.responses (
  event_code text,
  person_id uuid,
  date_id uuid,
  value text not null check (value in ('yes', 'maybe', 'no')),
  primary key (event_code, person_id, date_id),
  foreign key (event_code, person_id) references public.people on delete cascade,
  foreign key (event_code, date_id) references public.proposed_dates on delete cascade
);

create table public.menu_files (
  event_code text references public.events on delete cascade,
  id uuid,
  name text not null,
  created_at timestamptz not null default now(),
  removing boolean not null default false,
  primary key (event_code, id)
);
create table public.menus (
  event_code text references public.events on delete cascade,
  id uuid,
  position integer not null,
  name text not null,
  file_id uuid,
  warnings jsonb not null,
  primary key (event_code, id),
  foreign key (event_code, file_id) references public.menu_files
);
create table public.menu_categories (
  event_code text,
  menu_id uuid,
  name text,
  primary key (event_code, menu_id, name),
  foreign key (event_code, menu_id) references public.menus on delete cascade
);
create table public.menu_items (
  event_code text,
  menu_id uuid,
  id uuid,
  category text not null,
  position integer not null,
  price_pence integer check (price_pence >= 0),
  attributes jsonb not null,
  primary key (event_code, menu_id, id),
  foreign key (event_code, menu_id, category) references public.menu_categories on delete cascade
);
create table public.option_groups (
  event_code text,
  menu_id uuid,
  item_id uuid,
  id uuid,
  position integer not null,
  attributes jsonb not null,
  primary key (event_code, menu_id, item_id, id),
  foreign key (event_code, menu_id, item_id) references public.menu_items on delete cascade
);
create table public.menu_options (
  event_code text,
  menu_id uuid,
  item_id uuid,
  group_id uuid,
  id uuid,
  position integer not null,
  name text not null,
  price_pence integer not null check (price_pence >= 0),
  primary key (event_code, menu_id, item_id, group_id, id),
  foreign key (event_code, menu_id, item_id, group_id) references public.option_groups on delete cascade
);

create table public.orders (
  event_code text,
  person_id uuid,
  note text not null,
  dietary text not null,
  complete boolean not null,
  primary key (event_code, person_id),
  foreign key (event_code, person_id) references public.people on delete cascade
);
create table public.order_items (
  event_code text,
  person_id uuid,
  id uuid,
  position integer not null,
  price_pence integer not null check (price_pence >= 0),
  actual_price_pence integer check (actual_price_pence >= 0),
  quantity integer not null check (quantity > 0),
  snapshot jsonb not null,
  primary key (event_code, person_id, id),
  foreign key (event_code, person_id) references public.orders on delete cascade
);
create table public.order_options (
  event_code text,
  person_id uuid,
  line_id uuid,
  group_id uuid,
  option_id uuid,
  position integer not null,
  name text not null,
  price_pence integer not null check (price_pence >= 0),
  primary key (event_code, person_id, line_id, group_id, option_id),
  foreign key (event_code, person_id, line_id) references public.order_items on delete cascade
);
create table public.expenses (
  event_code text references public.events on delete cascade,
  id uuid,
  position integer not null,
  stage text not null check (stage in ('pre','night')),
  name text not null,
  quantity integer not null check (quantity > 0),
  price_pence integer not null check (price_pence >= 0),
  note text not null,
  primary key (event_code, id)
);
create table public.expense_allocations (
  event_code text,
  expense_id uuid,
  person_id uuid,
  primary key (event_code, expense_id, person_id),
  foreign key (event_code, expense_id) references public.expenses on delete cascade,
  foreign key (event_code, person_id) references public.people on delete cascade
);
create table public.payments (
  event_code text,
  person_id uuid,
  id uuid,
  position integer not null,
  amount_pence integer not null check (amount_pence > 0),
  note text not null,
  paid_at timestamptz not null,
  primary key (event_code, id),
  foreign key (event_code, person_id) references public.people on delete cascade
);
create table public.rate_limits (
  key text primary key,
  hits integer not null,
  renews_at timestamptz not null
);

create function public.event_snapshot(event_key text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('code', e.code, 'version', e.revision, 'lastActivityAt', e.last_activity_at, 'state',
    jsonb_build_object(
      'details', e.details, 'confirmedId', e.confirmed_id,
      'participants', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'attending', p.attending) order by p.position) from people p where p.event_code=e.code), '[]'),
      'dates', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'time', d.starts_at) order by d.position) from proposed_dates d where d.event_code=e.code), '[]'),
      'responses', coalesce((select jsonb_agg(jsonb_build_object('personId', r.person_id, 'dateId', r.date_id, 'value', r.value) order by r.date_id, r.person_id) from responses r where r.event_code=e.code), '[]'),
      'menus', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'warnings', m.warnings,
        'original', (select jsonb_build_object('id', f.id, 'name', f.name) from menu_files f where (f.event_code,f.id)=(m.event_code,m.file_id)),
        'items', coalesce((select jsonb_agg(i.attributes || jsonb_build_object('id', i.id, 'category', i.category, 'price', i.price_pence,
          'groups', coalesce((select jsonb_agg(g.attributes || jsonb_build_object('id', g.id,
            'choices', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'price', c.price_pence) order by c.position)
              from menu_options c where (c.event_code,c.menu_id,c.item_id,c.group_id)=(g.event_code,g.menu_id,g.item_id,g.id)), '[]')) order by g.position)
            from option_groups g where (g.event_code,g.menu_id,g.item_id)=(i.event_code,i.menu_id,i.id)), '[]')) order by i.position)
          from menu_items i where (i.event_code,i.menu_id)=(m.event_code,m.id)), '[]')) order by m.position) from menus m where m.event_code=e.code), '[]'),
      'orders', coalesce((select jsonb_agg(jsonb_build_object('personId', o.person_id, 'note', o.note, 'dietary', o.dietary, 'complete', o.complete,
        'lines', coalesce((select jsonb_agg(i.snapshot || jsonb_build_object('id', i.id, 'price', i.price_pence, 'actualPrice', i.actual_price_pence, 'quantity', i.quantity,
          'choices', coalesce((select jsonb_agg(jsonb_build_object('groupId', c.group_id, 'choiceId', c.option_id, 'name', c.name, 'price', c.price_pence) order by c.position)
            from order_options c where (c.event_code,c.person_id,c.line_id)=(i.event_code,i.person_id,i.id)), '[]')) order by i.position)
          from order_items i where (i.event_code,i.person_id)=(o.event_code,o.person_id)), '[]')) order by o.person_id) from orders o where o.event_code=e.code), '[]'),
      'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'stage', x.stage, 'name', x.name, 'quantity', x.quantity, 'price', x.price_pence, 'note', x.note,
        'people', (select jsonb_agg(a.person_id order by a.person_id) from expense_allocations a where (a.event_code,a.expense_id)=(x.event_code,x.id))) order by x.position)
        from expenses x where x.event_code=e.code), '[]'),
      'payments', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'personId', p.person_id, 'amount', p.amount_pence, 'note', p.note, 'date', p.paid_at) order by p.position)
        from payments p where p.event_code=e.code), '[]')
    )) from events e where e.code=event_key and e.deleting_at is null
$$;

create function public.save_event(event_key text, expected integer, body jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update events set revision=revision+1, last_activity_at=now(), details=body->'details',
    confirmed_id=(body->>'confirmedId')::uuid
    where code=event_key and revision=expected and deleting_at is null;
  if not found then return null; end if;

  delete from people where event_code=event_key;
  delete from proposed_dates where event_code=event_key;
  delete from menus where event_code=event_key;
  delete from expenses where event_code=event_key;
  insert into people select event_key, (p->>'id')::uuid, n, p->>'name', p->>'attending'
    from jsonb_array_elements(body->'participants') with ordinality as a(p,n);
  insert into proposed_dates select event_key, (d->>'id')::uuid, n, (d->>'time')::timestamptz
    from jsonb_array_elements(body->'dates') with ordinality as a(d,n);
  insert into responses select event_key, (r->>'personId')::uuid, (r->>'dateId')::uuid, r->>'value'
    from jsonb_array_elements(body->'responses') r;

  if exists (
    select 1 from jsonb_array_elements(body->'menus') m
    where m->'original' <> 'null' and not exists (
      select 1 from menu_files f where f.event_code=event_key and f.id=(m->'original'->>'id')::uuid and not f.removing
    )
  ) then raise exception 'Menu file unavailable' using errcode='23503'; end if;
  insert into menus select event_key, (m->>'id')::uuid, n, m->>'name', (m->'original'->>'id')::uuid, m->'warnings'
    from jsonb_array_elements(body->'menus') with ordinality as a(m,n);
  insert into menu_categories select distinct event_key, (m->>'id')::uuid, i->>'category'
    from jsonb_array_elements(body->'menus') m cross join lateral jsonb_array_elements(m->'items') i;
  insert into menu_items select event_key, (m->>'id')::uuid, (i->>'id')::uuid, i->>'category', n, (i->>'price')::integer,
      i - array['id','category','price','groups']
    from jsonb_array_elements(body->'menus') m cross join lateral jsonb_array_elements(m->'items') with ordinality as a(i,n);
  insert into option_groups select event_key, (m->>'id')::uuid, (i->>'id')::uuid, (g->>'id')::uuid, n, g - array['id','choices']
    from jsonb_array_elements(body->'menus') m cross join lateral jsonb_array_elements(m->'items') i
      cross join lateral jsonb_array_elements(i->'groups') with ordinality as a(g,n);
  insert into menu_options select event_key, (m->>'id')::uuid, (i->>'id')::uuid, (g->>'id')::uuid, (c->>'id')::uuid, n,
      c->>'name', (c->>'price')::integer
    from jsonb_array_elements(body->'menus') m cross join lateral jsonb_array_elements(m->'items') i
      cross join lateral jsonb_array_elements(i->'groups') g cross join lateral jsonb_array_elements(g->'choices') with ordinality as a(c,n);

  insert into orders select event_key, (o->>'personId')::uuid, o->>'note', o->>'dietary', (o->>'complete')::boolean
    from jsonb_array_elements(body->'orders') o;
  insert into order_items select event_key, (o->>'personId')::uuid, (i->>'id')::uuid, n, (i->>'price')::integer,
      (i->>'actualPrice')::integer, (i->>'quantity')::integer, i - array['id','price','actualPrice','quantity','choices']
    from jsonb_array_elements(body->'orders') o cross join lateral jsonb_array_elements(o->'lines') with ordinality as a(i,n);
  insert into order_options select event_key, (o->>'personId')::uuid, (i->>'id')::uuid, (c->>'groupId')::uuid, (c->>'choiceId')::uuid, n,
      c->>'name', (c->>'price')::integer
    from jsonb_array_elements(body->'orders') o cross join lateral jsonb_array_elements(o->'lines') i
      cross join lateral jsonb_array_elements(i->'choices') with ordinality as a(c,n);
  insert into expenses select event_key, (x->>'id')::uuid, n, x->>'stage', x->>'name', (x->>'quantity')::integer, (x->>'price')::integer, x->>'note'
    from jsonb_array_elements(body->'expenses') with ordinality as a(x,n);
  insert into expense_allocations select event_key, (x->>'id')::uuid, p::uuid
    from jsonb_array_elements(body->'expenses') x cross join lateral jsonb_array_elements_text(x->'people') p;
  insert into payments select event_key, (p->>'personId')::uuid, (p->>'id')::uuid, n, (p->>'amount')::integer, p->>'note', (p->>'date')::timestamptz
    from jsonb_array_elements(body->'payments') with ordinality as a(p,n);
  return event_snapshot(event_key);
end $$;

create function public.take_rate_limit(bucket text, maximum integer, seconds integer) returns boolean
language sql set search_path = public, pg_temp as $$
  insert into rate_limits (key, hits, renews_at) values (bucket, 1, now() + make_interval(secs => seconds))
  on conflict (key) do update set
    hits=case when rate_limits.renews_at<=now() then 1 else least(rate_limits.hits, maximum)+1 end,
    renews_at=case when rate_limits.renews_at<=now() then excluded.renews_at else rate_limits.renews_at end
  returning hits <= maximum
$$;

create function public.reserve_menu_file(event_key text, file_id uuid, file_name text) returns boolean
language plpgsql set search_path = public, pg_temp as $$
begin
  perform 1 from events where code=event_key and deleting_at is null for update;
  if not found then return false; end if;
  if (select count(*) from menu_files where event_code=event_key) >= 30 then return false; end if;
  insert into menu_files (event_code,id,name) values (event_key,file_id,file_name);
  return true;
end $$;

create function public.expire_events() returns table(code text)
language plpgsql set search_path = public, pg_temp as $$
begin
  update events set deleting_at=now() where deleting_at is null and last_activity_at < now() - interval '6 months';
  delete from rate_limits where renews_at < now();
  return query select e.code from events e where e.deleting_at is not null order by e.deleting_at limit 100;
end $$;

create function public.claim_unused_menu_files() returns table(event_code text,id uuid)
language plpgsql set search_path = public, pg_temp as $$
declare k text;
begin
  for k in select e.code from events e where e.deleting_at is null and exists (
    select 1 from menu_files f where f.event_code=e.code and f.created_at < now() - interval '1 day'
      and not exists (select 1 from menus m where (m.event_code,m.file_id)=(f.event_code,f.id))
  ) order by e.code limit 50 for update of e skip locked loop
    return query update menu_files f set removing=true where f.event_code=k and f.created_at < now() - interval '1 day'
      and not exists (select 1 from menus m where (m.event_code,m.file_id)=(f.event_code,f.id))
      returning f.event_code, f.id;
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['events','people','proposed_dates','responses','menu_files','menus','menu_categories',
    'menu_items','option_groups','menu_options','orders','order_items','order_options','expenses','expense_allocations',
    'payments','rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

revoke all on function public.event_snapshot(text), public.save_event(text,integer,jsonb),
  public.take_rate_limit(text,integer,integer), public.reserve_menu_file(text,uuid,text),
  public.expire_events(), public.claim_unused_menu_files() from public, anon, authenticated;
grant execute on function public.event_snapshot(text), public.save_event(text,integer,jsonb),
  public.take_rate_limit(text,integer,integer), public.reserve_menu_file(text,uuid,text),
  public.expire_events(), public.claim_unused_menu_files() to service_role;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('event-menus','event-menus',false,4000000,array['application/pdf','image/jpeg','image/png','text/plain'])
on conflict (id) do nothing;
