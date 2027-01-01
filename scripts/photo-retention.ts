// The daily job that erases expired ID photos: `npm run photos:retention`. Exits with an error when any photo could not be erased,
// so that the scheduled run is shown as failed and someone looks. Nothing is erased while no retention period is set.
import { runPhotoRetention } from "../src/server/retention";
import { lookupIn, routedPhotoStore } from "../src/server/photo-store";
import { runScript, withAdminDb } from "./admin-db";

runScript(async () => {
  const run = await withAdminDb((db, pool) => runPhotoRetention(pool, routedPhotoStore(lookupIn(db))));
  console.log(`Erased ${run.erased} ID photo(s), ${run.signatures ?? 0} signature(s) and ${run.numbers ?? 0} ID number(s). ${run.failed} could not be erased and will be tried again.`);
  if (run.failed > 0) process.exitCode = 1;
});
