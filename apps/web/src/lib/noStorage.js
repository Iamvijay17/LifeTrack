// Stands in for @supabase/storage-js (see the alias in vite.config.js). The Supabase client always makes a client for its file storage too; LifeTrack keeps no
// files there, and the real one was 9 KB of every first visit.
const missing = () => {
  throw new Error('Supabase Storage is left out of the web app. Remove the alias in vite.config.js to use it.')
}
export class StorageApiError extends Error {}
export class StorageClient {
  from = missing
}
