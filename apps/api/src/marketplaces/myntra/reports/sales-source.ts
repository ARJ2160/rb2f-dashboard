// Resolve at query time so replacing a mapper also fixes previously synced sales.
// The three joins are unique by profile and identifier. Never match on a title
// or a prefix of a rounded Style ID.
export const resolvedStyleSales = `(
  select s.profile_id, s.date, s.state, s.revenue, s.units, s.title,
    coalesce(d.style_id, a.style_id, s.style_id) style_id,
    upper(coalesce(nullif(trim(d.category), ''), nullif(trim(a.category), ''),
      nullif(trim(s.article_type), ''), 'UNMAPPED')) category
  from my_daily_style_sales s
  left join my_style_map d on d.profile_id=s.profile_id and d.style_id=s.style_id
  left join my_style_sku_map k on d.style_id is null and k.profile_id=s.profile_id and k.seller_sku=s.seller_sku
  left join my_style_map a on a.profile_id=k.profile_id and a.style_id=k.style_id
)`;
