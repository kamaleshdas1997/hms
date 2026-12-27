// Puts a built release live, or leaves the one before it in place. Run by .github/workflows/deploy.yml after `vercel build`.
//   1. Upload the release without making it live, and check it at its own address.
//   2. Make it live, and check again.
//   3. If that fails, restore the release that was live before, and check that.
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { liveRelease, smokeCheck } from "./smoke-check.mjs";

/** The deployment's address in what the Vercel CLI printed: JSON in a script, plain text otherwise. */
export function deploymentUrl(output) {
  let found;
  try {
    const json = JSON.parse(output);
    found = json.deployment?.url ?? json.url;
  } catch {
    found = output.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi)?.at(-1);
  }
  if (typeof found !== "string" || !found) throw new Error("Vercel did not give the address of the deployment.");
  return `https://${found.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
}

/**
 * @param {object} deps
 * @param {(...args: string[]) => Promise<string>} deps.vercel Runs the Vercel CLI and gives back what it printed.
 * @param {(url: string, release?: string, staged?: boolean) => Promise<{ ok: boolean, reason: string }>} deps.check
 * @param {(url: string) => Promise<string | null>} deps.answering The release an address serves now.
 * @param {string} deps.url The address hotels use.
 * @param {string} deps.release The commit being released.
 * @param {(line: string) => void} [deps.log]
 * @param {number} [deps.retryMs] The wait between tries at a rollback.
 * @returns {Promise<{ ok: boolean, live: "new" | "previous" | "unknown", message: string }>}
 */
export async function release({ vercel, check, answering, url, release: wanted, log = console.log, retryMs = 60_000 }) {
  // Know the way back before changing anything.
  const releaseBefore = await answering(url);
  let previous = null;
  try {
    previous = deploymentUrl(await vercel("inspect", url, "--json"));
  } catch (error) {
    if (releaseBefore !== null) throw new Error(`An app is live, but Vercel did not say which deployment it is, so there would be no way back. Nothing was changed. ${error.message}`);
    log("Nothing is live yet: this is the first release.");
  }

  const staged = deploymentUrl(await vercel("deploy", "--prebuilt", "--prod", "--skip-domain", "--yes", "--json"));
  log(`Uploaded ${staged}. It is not live yet.`);
  const before = await check(staged, wanted, true);
  if (!before.ok) return { ok: false, live: previous ? "previous" : "unknown", message: `The new release failed its check before going live, so it was not made live: ${before.reason}.` };

  let problem = "";
  try {
    await vercel("promote", staged, "--yes", "--timeout", "5m");
  } catch (error) {
    problem = `Vercel reported a problem while making it live: ${error.message}`; // it may be live all the same: look
    log(problem);
  }
  const after = await check(url, wanted);
  if (after.ok) return { ok: true, live: "new", message: "The new release is live and passed its check." };
  problem = [problem, after.reason].filter(Boolean).join(" ");

  if (!previous) return { ok: false, live: "unknown", message: `The first release failed its check, and there is no earlier one to restore: ${problem}.` };
  if (releaseBefore !== null && releaseBefore !== wanted && (await answering(url)) === releaseBefore) {
    return { ok: false, live: "previous", message: `The new release did not go live. The previous one is still answering: ${problem}.` };
  }
  log(`Restoring ${previous}.`);
  let failure = "";
  for (let i = 1; i <= 3; i++) {
    try {
      await vercel("rollback", previous, "--yes", "--timeout", "5m");
      failure = "";
      break;
    } catch (error) {
      failure = error.message; // Vercel refuses a rollback while another switch is still running
      log(`Try ${i} of 3: ${failure}`);
      if (i < 3) await new Promise((r) => setTimeout(r, retryMs));
    }
  }
  const restored = await check(url, releaseBefore ?? undefined);
  if (restored.ok) return { ok: false, live: "previous", message: `The new release failed after going live, and the previous one was restored: ${problem}.` };
  return { ok: false, live: "unknown", message: `The new release failed (${problem}) and the previous one could NOT be restored (${failure || restored.reason}). Act now: run the "Roll back the app" workflow with ${previous}.` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const need = (name) => {
    if (!process.env[name]) throw new Error(`${name} is not set.`);
    return process.env[name];
  };
  const run = promisify(execFile);
  try {
    const token = need("VERCEL_TOKEN");
    const cli = need("VERCEL_CLI");
    const vercel = async (...args) => {
      try {
        const { stdout } = await run("npx", ["--yes", cli, ...args, "--token", token], { maxBuffer: 32 * 1024 * 1024 });
        return stdout;
      } catch (error) {
        // The command line holds the token, so only what Vercel said is passed on.
        throw new Error(`vercel ${args[0]} failed: ${String(error.stderr || error.stdout || "no message").replaceAll(token, "***").trim().slice(-500)}`);
      }
    };
    const result = await release({
      vercel, url: need("PRODUCTION_URL").replace(/\/$/, ""), release: need("GITHUB_SHA"), answering: (url) => liveRelease(url),
      check: (url, wanted, staged) => smokeCheck(url, { release: wanted, bypass: staged ? process.env.VERCEL_AUTOMATION_BYPASS_SECRET : undefined }),
    });
    console.log(result.message);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.message}\n`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `message=${result.message.replace(/\s+/g, " ")}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
