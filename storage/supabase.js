import { createClient } from '@supabase/supabase-js';

// How long a download link from Supabase stays valid, in seconds
const DOWNLOAD_LINK_SECONDS = 60;

// Keeps uploaded files in a private Supabase Storage bucket.
// Downloads go through short-lived signed URLs, so files are never public.
export function createSupabaseStorage({ url, key, bucket }) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const files = client.storage.from(bucket);

  return {
    name: 'supabase',

    async save(storageKey, buffer, contentType) {
      const { error } = await files.upload(storageKey, buffer, { contentType, upsert: false });
      if (error) throw error;
    },

    async remove(storageKeys) {
      if (storageKeys.length === 0) return;
      const { error } = await files.remove(storageKeys);
      if (error) throw error;
    },

    async sendDownload(res, file) {
      const { data, error } = await files.createSignedUrl(file.storageKey, DOWNLOAD_LINK_SECONDS, {
        download: file.name,
      });
      if (error) throw error;
      res.redirect(data.signedUrl);
    },
  };
}
