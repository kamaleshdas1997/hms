# Launch readiness (#55)

Where each launch check stands. Checks that need a person or an outside party stay open on purpose: nothing here is ticked unless a test or a person has shown it.

| Check | State | Where |
| --- | --- | --- |
| Every page and API is tested for the wrong role and the wrong hotel | Done | `e2e/access.spec.ts` (browser: logged out, manager, owner, other hotel's owner, app owner). `tests/route-coverage.test.ts` fails when a page or API is added without being listed there. Database isolation: `tests/isolation.test.ts`. |
| Security headers | Done | `src/shared/security-headers.ts`, set in `next.config.ts`, checked in `tests/hardening.test.ts` and `e2e/access.spec.ts` |
| Rate limits | Done, with a limit | `src/server/rate-limit.ts`, applied in `src/proxy.ts`: 30 posts a minute to the login and password pages and 300 requests a minute to `/api`, per address. Counted in memory per copy of the app, and the login and password pages, sync (60 a minute per device) and exports (20 a minute per person) are also counted in the database (`hms.rate_limit_take`), so those limits hold across copies. Devices wait as long as the server asks. Wrong passwords and wrong two-step codes are counted in the database and hold across copies. |
| Dependency checks | Done | `node scripts/check-audit.mjs` runs in CI (`checks.yml`) and fails on an unreviewed high or critical weakness. Two known ones in the Prisma command line tool are listed there with the reason they cannot be reached by the running app. Dependabot (`.github/dependabot.yml`) opens weekly update pull requests. |
| Errors reported without guest details or ID photos | Done | `src/server/errors.ts` (`withoutValues`), `src/server/error-report.ts` and `src/instrumentation.ts`. The log keeps the error kind, the database code and the path, never the query string, the body or a database message that can repeat a value. Tests in `tests/hardening.test.ts`. |
| A full stay works from onboarding to booking, checkout, bill and report | Done | `e2e/two-devices.spec.ts` (onboarding by the app owner, rooms, booking, payment, check-in, checkout, bill, report) and `e2e/bills.spec.ts` |
| A full stay offline on two devices, both synced, totals checked | Done | `e2e/two-devices.spec.ts`: two browsers, each offline for a whole stay, then synced; the server's report and GST summary and both devices are checked. |
| A restore from backup, including ID photo storage, tested again | **Open** | Needs the real project's backups (#19). |
| An accountant has confirmed the GST rates and bill format | **Open** | Needs an accountant (#21, #42, #43). |
| The privacy notice and ID retention period are final | **Open** | The period is not decided, so automatic deletion is off and the app owner sees a warning (#33). The notice wording needs a decision. |
| Offline use tested on a real Android phone, iPhone and front desk PC | **Open** | Needs the real devices. The browser tests use Chrome's phone and desktop modes only. |

Not tested in a browser: the 100 rooms by 30 days calendar render time, the front desk's read-only screens after a plan ends, and how phone PDF viewers show a bill.
