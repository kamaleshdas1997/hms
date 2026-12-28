/**
 * The offline screens (online chip, sync bar, devices, held changes) are hidden for now. The local data layer and sync
 * still run underneath. Set NEXT_PUBLIC_SHOW_OFFLINE=1 to bring the screens back.
 */
export const SHOW_OFFLINE = process.env.NEXT_PUBLIC_SHOW_OFFLINE === "1";
