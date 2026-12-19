-- 0033: Manual QRIS orders for Kelola subscriptions (no payment gateway/webhook).
-- Order amounts and terms are selected by the API from the shared server catalog.

create table if not exists public.manual_qris_orders (
  id uuid primary key default gen_random_uuid(),
  invoice_id text not null unique,
  plan_code text not null check (plan_code in ('ast-sachet', 'ast-hemat', 'ast-keluarga')),
  plan_name text not null,
  amount_idr integer not null check (amount_idr > 0),
  duration_days smallint not null check (duration_days in (7, 30)),
  qris_asset text not null,
  buyer_name text not null,
  buyer_email text not null,
  buyer_contact text not null,
  status text not null default 'menunggu_pembayaran'
    check (status in ('menunggu_pembayaran', 'menunggu_verifikasi', 'disetujui', 'ditolak')),
  payment_reported_at timestamptz,
  household_id uuid references public.households(id) on delete set null,
  reviewed_by uuid,
  reviewed_at timestamptz,
  reviewer_note text,
  active_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists manual_qris_orders_status_created_idx
  on public.manual_qris_orders (status, created_at desc);
create index if not exists manual_qris_orders_buyer_email_idx
  on public.manual_qris_orders (lower(buyer_email), created_at desc);

alter table public.manual_qris_orders enable row level security;
revoke all on public.manual_qris_orders from public, anon, authenticated, karaya_api;

create or replace function public.create_manual_qris_order(
  p_invoice_id text,
  p_plan_code text,
  p_plan_name text,
  p_amount_idr integer,
  p_duration_days smallint,
  p_qris_asset text,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_contact text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.manual_qris_orders;
begin
  insert into public.manual_qris_orders (
    invoice_id, plan_code, plan_name, amount_idr, duration_days, qris_asset,
    buyer_name, buyer_email, buyer_contact
  ) values (
    p_invoice_id, p_plan_code, p_plan_name, p_amount_idr, p_duration_days, p_qris_asset,
    trim(p_buyer_name), lower(trim(p_buyer_email)), trim(p_buyer_contact)
  ) returning * into v_order;

  return jsonb_build_object(
    'id', v_order.id,
    'invoice_id', v_order.invoice_id,
    'plan_code', v_order.plan_code,
    'plan_name', v_order.plan_name,
    'amount_idr', v_order.amount_idr,
    'duration_days', v_order.duration_days,
    'qris_asset', v_order.qris_asset,
    'status', v_order.status,
    'created_at', v_order.created_at
  );
end;
$$;

create or replace function public.get_manual_qris_order(p_invoice_id text)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', o.id,
    'invoice_id', o.invoice_id,
    'plan_code', o.plan_code,
    'plan_name', o.plan_name,
    'amount_idr', o.amount_idr,
    'duration_days', o.duration_days,
    'qris_asset', o.qris_asset,
    'status', o.status,
    'payment_reported_at', o.payment_reported_at,
    'reviewed_at', o.reviewed_at,
    'reviewer_note', o.reviewer_note,
    'active_until', o.active_until,
    'created_at', o.created_at
  )
  from public.manual_qris_orders o
  where o.invoice_id = p_invoice_id;
$$;

create or replace function public.mark_manual_qris_order_paid(p_invoice_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.manual_qris_orders;
begin
  update public.manual_qris_orders
  set status = 'menunggu_verifikasi', payment_reported_at = coalesce(payment_reported_at, now()), updated_at = now()
  where invoice_id = p_invoice_id and status = 'menunggu_pembayaran';

  select * into v_order from public.manual_qris_orders where invoice_id = p_invoice_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;

  return jsonb_build_object(
    'id', v_order.id,
    'invoice_id', v_order.invoice_id,
    'plan_code', v_order.plan_code,
    'plan_name', v_order.plan_name,
    'amount_idr', v_order.amount_idr,
    'duration_days', v_order.duration_days,
    'qris_asset', v_order.qris_asset,
    'status', v_order.status,
    'payment_reported_at', v_order.payment_reported_at,
    'reviewer_note', v_order.reviewer_note,
    'active_until', v_order.active_until,
    'created_at', v_order.created_at
  );
end;
$$;

create or replace function public.list_manual_qris_orders_for_current_user()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'invoice_id', o.invoice_id,
    'plan_code', o.plan_code,
    'plan_name', o.plan_name,
    'amount_idr', o.amount_idr,
    'duration_days', o.duration_days,
    'status', o.status,
    'payment_reported_at', o.payment_reported_at,
    'reviewed_at', o.reviewed_at,
    'reviewer_note', o.reviewer_note,
    'active_until', o.active_until,
    'created_at', o.created_at
  ) order by o.created_at desc), '[]'::jsonb)
  from public.manual_qris_orders o
  where lower(o.buyer_email) = (
    select lower(u.email) from auth.users u where u.id = auth.uid()
  );
$$;

create or replace function public.list_manual_qris_orders_admin()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(order_data order by created_at desc), '[]'::jsonb)
  from (
    select o.created_at,
      jsonb_build_object(
        'id', o.id,
        'invoice_id', o.invoice_id,
        'plan_code', o.plan_code,
        'plan_name', o.plan_name,
        'amount_idr', o.amount_idr,
        'duration_days', o.duration_days,
        'buyer_name', o.buyer_name,
        'buyer_email', o.buyer_email,
        'buyer_contact', o.buyer_contact,
        'status', o.status,
        'payment_reported_at', o.payment_reported_at,
        'household_id', o.household_id,
        'reviewed_by', o.reviewed_by,
        'reviewed_at', o.reviewed_at,
        'reviewer_note', o.reviewer_note,
        'active_until', o.active_until,
        'created_at', o.created_at,
        'matching_households', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', h.id,
            'name', h.name,
            'plan_tier', h.plan_tier,
            'plan_expires_at', h.plan_expires_at
          ) order by h.created_at desc), '[]'::jsonb)
          from public.households h
          join public.household_members hm on hm.household_id = h.id and hm.deleted_at is null
          join auth.users u on u.id = hm.user_id
          where lower(u.email) = lower(o.buyer_email)
            and h.deleted_at is null
            and h.merged_into_household_id is null
        )
      ) as order_data
    from public.manual_qris_orders o
    order by o.created_at desc
    limit 200
  ) listed;
$$;

create or replace function public.approve_manual_qris_order(
  p_order_id uuid,
  p_household_id uuid,
  p_reviewer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.manual_qris_orders;
  v_tier text;
  v_old_expiry timestamptz;
  v_new_expiry timestamptz;
begin
  select * into v_order from public.manual_qris_orders where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;

  if v_order.status = 'disetujui' then
    if v_order.household_id is distinct from p_household_id then
      raise exception using errcode = 'P0001', message = 'order_already_approved_for_another_household';
    end if;
    return jsonb_build_object(
      'id', v_order.id,
      'invoice_id', v_order.invoice_id,
      'status', v_order.status,
      'household_id', v_order.household_id,
      'active_until', v_order.active_until,
      'idempotent', true
    );
  end if;
  if v_order.status <> 'menunggu_verifikasi' then
    raise exception using errcode = 'P0001', message = 'order_not_waiting_verification';
  end if;

  select h.plan_tier, h.plan_expires_at
  into v_tier, v_old_expiry
  from public.households h
  where h.id = p_household_id
    and h.deleted_at is null
    and h.merged_into_household_id is null
    and exists (
      select 1 from public.household_members hm
      join auth.users u on u.id = hm.user_id
      where hm.household_id = h.id
        and hm.deleted_at is null
        and lower(u.email) = lower(v_order.buyer_email)
    )
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'buyer_email_not_household_member';
  end if;
  if v_tier = 'lifetime' then
    raise exception using errcode = 'P0001', message = 'household_has_lifetime_plan';
  end if;

  v_new_expiry := greatest(
    now(),
    case when v_tier = 'pro' and v_old_expiry > now() then v_old_expiry else now() end
  ) + make_interval(days => v_order.duration_days);

  update public.households
  set plan_tier = 'pro',
      plan_expires_at = v_new_expiry,
      entitlements = coalesce(entitlements, '{}'::jsonb) || jsonb_build_object(
        'api_access', true,
        'receipt_storage', true,
        'price_compare', true,
        'multi_member', true,
        'shopping_stock', true,
        'beneficiary', true,
        'excel_export', true
      ),
      updated_at = now()
  where id = p_household_id;

  update public.manual_qris_orders
  set status = 'disetujui', household_id = p_household_id,
      reviewed_by = p_reviewer_id, reviewed_at = now(), active_until = v_new_expiry, updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return jsonb_build_object(
    'id', v_order.id,
    'invoice_id', v_order.invoice_id,
    'status', v_order.status,
    'household_id', v_order.household_id,
    'reviewed_by', v_order.reviewed_by,
    'reviewed_at', v_order.reviewed_at,
    'active_until', v_order.active_until,
    'idempotent', false
  );
end;
$$;

create or replace function public.reject_manual_qris_order(
  p_order_id uuid,
  p_reviewer_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.manual_qris_orders;
begin
  select * into v_order from public.manual_qris_orders where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  if v_order.status = 'ditolak' then
    return jsonb_build_object('id', v_order.id, 'invoice_id', v_order.invoice_id, 'status', v_order.status, 'idempotent', true);
  end if;
  if v_order.status <> 'menunggu_verifikasi' then
    raise exception using errcode = 'P0001', message = 'order_not_waiting_verification';
  end if;

  update public.manual_qris_orders
  set status = 'ditolak', reviewed_by = p_reviewer_id, reviewed_at = now(),
      reviewer_note = nullif(trim(p_reason), ''), updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return jsonb_build_object(
    'id', v_order.id,
    'invoice_id', v_order.invoice_id,
    'status', v_order.status,
    'reviewed_by', v_order.reviewed_by,
    'reviewed_at', v_order.reviewed_at,
    'reviewer_note', v_order.reviewer_note,
    'idempotent', false
  );
end;
$$;

revoke all on function public.create_manual_qris_order(text, text, text, integer, smallint, text, text, text, text) from public, anon, authenticated;
revoke all on function public.get_manual_qris_order(text) from public, anon, authenticated;
revoke all on function public.mark_manual_qris_order_paid(text) from public, anon, authenticated;
revoke all on function public.list_manual_qris_orders_for_current_user() from public, anon, karaya_api;
revoke all on function public.list_manual_qris_orders_admin() from public, anon, authenticated;
revoke all on function public.approve_manual_qris_order(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.reject_manual_qris_order(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.create_manual_qris_order(text, text, text, integer, smallint, text, text, text, text) to karaya_api;
grant execute on function public.get_manual_qris_order(text) to karaya_api;
grant execute on function public.mark_manual_qris_order_paid(text) to karaya_api;
grant execute on function public.list_manual_qris_orders_for_current_user() to authenticated;
grant execute on function public.list_manual_qris_orders_admin() to karaya_api;
grant execute on function public.approve_manual_qris_order(uuid, uuid, uuid) to karaya_api;
grant execute on function public.reject_manual_qris_order(uuid, uuid, text) to karaya_api;
