// Lists HeyGen avatar looks and voices so you can fill HEYGEN_AVATAR_ID and HEYGEN_VOICE_ID in .env.local.
// Usage: node scripts/heygen-list.cjs   (needs HEYGEN_API_KEY in .env.local)
require('@next/env').loadEnvConfig(process.cwd());
const key = (process.env.HEYGEN_API_KEY || '').trim();
if (!key) { console.error('Set HEYGEN_API_KEY in .env.local first (https://platform.heygen.com/api-keys).'); process.exit(1); }
const get = async (path) => { const r = await fetch('https://api.heygen.com' + path, { headers: { 'X-Api-Key': key } }); if (!r.ok) throw new Error(path + ' -> HTTP ' + r.status); return (await r.json()).data || []; };
(async () => {
  console.log('AVATAR LOOKS (use the id as HEYGEN_AVATAR_ID)');
  for (const l of (await get('/v3/avatars/looks?ownership=public&limit=20')).slice(0, 20)) console.log(' ', l.id, '-', l.name || '');
  console.log('\nVOICES (use voice_id as HEYGEN_VOICE_ID)');
  for (const v of (await get('/v3/models/audio/voices?type=public&limit=20')).slice(0, 20)) console.log(' ', v.voice_id, '-', v.name, `(${v.gender || '?'})`);
})().catch(e => { console.error(e.message); process.exit(1); });
