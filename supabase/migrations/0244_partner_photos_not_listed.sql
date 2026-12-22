-- 0244: nobody lists the partner photos.
--
-- 0142 gave the bucket a select policy for every role, so anyone could list
-- its files (Supabase's advisor: public_bucket_allows_listing). The other
-- public buckets lost theirs in 0031 (SEC-020). Nothing needs it: a photo
-- loads through its public URL, which does not go through RLS, and the admin
-- panel uploads and deletes with the service role.
-- tests/supabase/storage_policies.test.ts now checks every public bucket.

drop policy if exists "vendor_partner_photos_public_read" on storage.objects;
