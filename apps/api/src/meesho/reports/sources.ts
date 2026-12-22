// Profile-scoped queries use $1 for the profile throughout the report API.
// A curated SKU mapper wins. A BR can supply the name and an unambiguous
// category without writing into the user's mapper.
export const meeshoItems = `(
  select profile_id, sku,
    coalesce(max(title) filter (where mapped), max(title), '') title,
    coalesce(max(category) filter (where mapped),
             case when min(category)=max(category) then max(category) end, 'UNMAPPED') category
  from (
    select profile_id, sku, nullif(trim(title),'') title,
      nullif(nullif(upper(trim(category)), ''),'UNMAPPED') category, true mapped
    from me_sku_map where profile_id=$1
    union all
    select profile_id, sku, nullif(trim(title),''), nullif(upper(trim(category)),''), false
    from me_daily_sku_sales where profile_id=$1
  ) items
  group by profile_id, sku
)`;

// Separate Orders reports override BR statuses for the same brand, day and
// SKU, independent of upload order. A BR without statuses provides no net data.
export const meeshoNet = `(
  select profile_id, date, sku, net_revenue, net_units, returned_units, rto_units, cancelled_units
  from me_order_agg where profile_id=$1
  union all
  select b.profile_id, b.date, b.sku, b.net_revenue, b.net_units, b.returned_units, b.rto_units, b.cancelled_units
  from me_daily_sku_sales b
  where b.profile_id=$1 and b.net_units is not null and not exists (
    select 1 from me_order_agg o
    where o.profile_id=b.profile_id and o.date=b.date and o.sku=b.sku
  )
)`;
