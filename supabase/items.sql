-- Pictures the owner adds to items in the price list. Private: only the signed-in owner sees and changes their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('items', 'items', false, 1048576, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists items_own on storage.objects;
create policy items_own on storage.objects for all to authenticated
  using (bucket_id = 'items' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'items' and (storage.foldername(name))[1] = auth.uid()::text);
