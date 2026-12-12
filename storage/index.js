import { createLocalStorage } from './local.js';
import { createSupabaseStorage } from './supabase.js';

const { SUPABASE_URL, SUPABASE_KEY, SUPABASE_BUCKET, UPLOAD_DIR } = process.env;

// Files go to Supabase Storage when it is configured, otherwise to a local folder
const storage =
  SUPABASE_URL && SUPABASE_KEY && SUPABASE_BUCKET
    ? createSupabaseStorage({ url: SUPABASE_URL, key: SUPABASE_KEY, bucket: SUPABASE_BUCKET })
    : createLocalStorage(UPLOAD_DIR || 'uploads');

export default storage;
