-- Monthly image-generation allowance per plan (feature 'images' in plan_entitlements; NULL = unlimited).
-- Placeholder numbers: adjust to your costs. A plan with no row has no access (the route answers UPGRADE_REQUIRED).
INSERT INTO plan_entitlements (plan_id, feature, enabled, monthly_limit)
SELECT p.id, 'images', true,
  CASE p.id
    WHEN 'free' THEN 5 WHEN 'go' THEN 50 WHEN 'plus' THEN 200 WHEN 'pro100' THEN 500
    WHEN 'pro200' THEN 1000 WHEN 'business' THEN 200 WHEN 'business-premium' THEN 500
    ELSE NULL END
FROM plans p
ON CONFLICT (plan_id, feature) DO NOTHING;
