/**
 * OFFLINE MODE IS SWITCHED OFF FOR NOW. With this off:
 *  - the service worker is not registered (and an old one is removed), so nothing is kept for offline opening;
 *  - there is no PIN: the device's data opens by itself once the person is logged in (src/local/use-offline.ts);
 *  - the offline screens (online chip, sync bar, Devices, Held changes, the "needs the internet" list) are hidden.
 * The front desk still reads and writes the device's own database and sends changes to the server straight away while
 * online, so it works as before. Set NEXT_PUBLIC_SHOW_OFFLINE=1 to bring the offline mode back, in full.
 */
export const SHOW_OFFLINE = process.env.NEXT_PUBLIC_SHOW_OFFLINE === "1";
