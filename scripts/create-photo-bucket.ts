// Creates the private bucket for ID photos. Run once per Supabase project: `npm run storage:create-bucket`.
import { createClient } from "@supabase/supabase-js";
import { env } from "../src/server/env";

const PHOTO_BUCKET = "id-photos";
const supabase = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
const { data: found } = await supabase.storage.getBucket(PHOTO_BUCKET);
if (found) {
  if (found.public) throw new Error(`The bucket ${PHOTO_BUCKET} is public. Make it private in the Supabase dashboard.`);
  console.log(`The bucket ${PHOTO_BUCKET} exists and is private.`);
} else {
  const { error } = await supabase.storage.createBucket(PHOTO_BUCKET, { public: false });
  if (error) throw error;
  console.log(`Created the private bucket ${PHOTO_BUCKET}.`);
}
