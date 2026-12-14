// The publishable key is meant for browsers, but it is only safe if RLS is enabled (see migration.sql part 5).
const CONFIG = {
  SUPABASE_URL: 'https://crgatoxxrlekgvhalagx.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_QCHd47bhPxQOtW7igTuTmQ_v4aoX2Ku',
  EVIDENCE_BUCKET: 'evidence', // private Supabase storage bucket that holds evidence.storage_path files
  // If your evidence lives on Cloudinary and storage_path holds only the public ID (not a full https link),
  // set EVIDENCE_SOURCE to 'cloudinary'. Full https links work either way. Never put the Cloudinary API secret here.
  EVIDENCE_SOURCE: 'supabase',
  CLOUDINARY_CLOUD: 'albuiox6',
  PAGE_SIZE: 25,
  TAKEOVER_SECONDS: 60
};
