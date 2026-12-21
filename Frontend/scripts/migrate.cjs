const fs = require('node:fs');
const path = require('node:path');
require('@next/env').loadEnvConfig(process.cwd());
const { Client } = require('pg');

async function migrate() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.POSTGRES_SSL === 'true' ? { rejectUnauthorized: true, ca: process.env.POSTGRES_CA || undefined } : undefined,
  });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(18203001)');
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    for (const name of ['admin.postgresql.sql', '002_admin_sessions.sql', 'extensions.postgresql.sql', '005_platform_api.sql', '006_operations_records.sql', '007_accounts_operations.sql', '008_plans_subscriptions.sql', '009_rename_pro_plans.sql', '010_access_rules.sql', '011_subscription_periods.sql', '012_sidebar.sql', '013_project_settings.sql', '014_sidebar_icons.sql', '015_chat_messages.sql', '016_search_research.sql', '017_connectors.sql', '018_code_agent.sql', '019_plugins_catalog.sql', '020_search_index.sql', '021_plugin_preferences.sql', '022_user_admin_extras.sql', '023_user_accounts.sql', '024_email_verification.sql', '025_payment_methods.sql', '026_payments_ledger.sql', '027_device_signals.sql', '028_account_deletion.sql', '029_linqext.sql', '030_linqext_keyboard.sql', '031_linqext_typing.sql', '032_linqext_modes_quota.sql', '033_aztrade_ai.sql', '034_inference_attempts.sql', '035_video_jobs.sql', '036_image_scans.sql', '037_imap_accounts.sql', '038_video_provider.sql', '039_video_uploads.sql', '040_translations.sql', '041_sidebar_aztrade.sql', '042_aztrade_daily_quota.sql', '043_monitoring.sql', '044_monitor_recurrence.sql', '045_image_scan_verification.sql', '046_image_caption_checks.sql', '047_image_provider_requests.sql', '048_image_provider_usage.sql', '049_image_generation_limits.sql', '050_generated_images.sql', '051_upload_kind.sql', '052_image_to_video.sql', '053_video_options.sql', '054_heygen_provider.sql']) {
      if ((await db.query('SELECT 1 FROM schema_migrations WHERE name=$1', [name])).rowCount) continue;
      await db.query(fs.readFileSync(path.join(__dirname, '..', '..', 'Backend', 'database', 'migrations', name), 'utf8'));
      await db.query('INSERT INTO schema_migrations(name) VALUES($1)', [name]);
      console.log('Applied', name);
    }
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { await db.end(); }
}
migrate().catch(error => { console.error(error.message); process.exitCode = 1; });
