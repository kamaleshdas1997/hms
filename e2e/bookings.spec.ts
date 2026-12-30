import { execFileSync } from "../tests/exec";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { openMenu } from "./menu";
import { addRoomType, addRoomsForm } from "./rooms-ui";
import { fillGuestId } from "./guest-id";

const PASSWORD = "my-own-password-1";
const PIN = "246810";
const newEmail = () => `${randomUUID()}@example.com`;

async function logInAndChoosePassword(page: Page, email: string, temporary: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).not.toHaveURL("/change-password");
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

test("a booking is made, found and edited on the front desk without the internet, then reaches the server", async ({ page, browser, context }) => {
  test.setTimeout(180_000);
  const hotelName = `Desk ${randomUUID().slice(0, 6)}`;
  const ownerEmail = newEmail();
  const superEmail = newEmail();
  const output = execFileSync("npm", ["run", "--silent", "user:create-super", "--", superEmail, "App Owner"], { encoding: "utf8" });
  const admin = await (await browser.newContext()).newPage();
  await logInAndChoosePassword(admin, superEmail, output.match(/shown once\): (\S+)/)![1]!);
  await admin.goto("/admin/hotels/new");
  await admin.getByLabel("Hotel name").fill(hotelName);
  await admin.getByLabel("Subscription plan").selectOption({ label: "Starter: ₹999 per month" });
  await admin.getByLabel("Owner name").fill("Asha");
  await admin.getByLabel("Owner email").fill(ownerEmail);
  await admin.getByRole("button", { name: "Create hotel" }).click();
  const temporary = await admin.getByTestId("temporary-password").innerText();

  await logInAndChoosePassword(page, ownerEmail, temporary);
  await addRoomType(page, "Double", "2000");
  const one = await addRoomsForm(page, "one");
  await one.getByLabel("Room number").fill("101");
  // The usual rate for the price is filled in, and the owner types another.
  await expect(one.getByLabel("GST rate (%)")).toHaveValue("5");
  await one.getByLabel("GST rate (%)").fill("12.5");
  await one.getByRole("button", { name: "Add room" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Open room 101" })).toBeVisible();
  await expect(page.getByText("12.5%", { exact: true })).toBeVisible();

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByText("Set a PIN for offline use")).toBeVisible();
  await page.getByLabel("New PIN (6 digits)").fill(PIN);
  await page.getByLabel("Repeat PIN").fill(PIN);
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("sync-connection")).toBeVisible();
  await openMenu(page);
  await page.getByRole("navigation").getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Front desk: ${hotelName}` })).toBeVisible();
  await page.waitForFunction(async () => Boolean(await caches.match("/desk")));

  await context.setOffline(true);
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await page.getByRole("button", { name: "New booking" }).click();
  const form = page.getByRole("form", { name: "New booking" });
  await form.getByLabel("Guest name").fill("Ravi Kumar");
  await form.getByLabel("Phone").fill("98765 43210");
  await form.getByLabel("Check-in date").fill("2031-05-10");
  await form.getByLabel("Checkout date").fill("2031-05-12");
  // The room type narrows the rooms and shows how many are free.
  await expect(form.getByLabel("Room type").locator("option", { hasText: /Double: 1 free of 1/ })).toHaveCount(1);
  await form.getByLabel("Room type").selectOption({ label: "Double: 1 free of 1" });
  await form.getByLabel(/^Room \(only/).selectOption({ label: "Room 101" });
  await expect(form.getByText("Listed price: ₹2,000 per night")).toBeVisible();
  await expect(form.getByRole("row", { name: /Amount to pay/ })).toContainText("₹4,000");
  await form.getByLabel(/Price per night/).fill("1800"); // the charged price changes, the listed one stays visible
  await expect(form.getByRole("row", { name: /Amount to pay/ })).toContainText("₹3,600");
  await expect(form.getByText("Listed price: ₹2,000 per night")).toBeVisible();
  await form.getByLabel("Paid now (₹), leave empty for none").fill("1000"); // partly paid
  await fillGuestId(form);
  await form.getByRole("button", { name: "Save booking" }).click();

  const list = page.getByRole("region", { name: "Bookings" });
  await expect(list.getByText("Ravi Kumar", { exact: true })).toBeVisible();
  await expect(list).toContainText("Not confirmed yet");
  await list.getByLabel(/Find by guest name/).fill("987654");
  await expect(list.getByText("Ravi Kumar", { exact: true })).toBeVisible();
  await list.getByLabel(/Find by guest name/).fill("nobody");
  await expect(list.getByText("No booking matches.")).toBeVisible();
  await list.getByLabel(/Find by guest name/).fill("101");
  await list.getByRole("button", { name: "Open Ravi Kumar" }).click();

  // The money: the balance is worked out, never typed, and an overpayment asks first.
  const money = page.getByRole("region", { name: "Payments" });
  await expect(money.getByRole("row", { name: /Status/ })).toContainText("Partly paid");
  await expect(money.getByRole("row", { name: /Still due/ })).toContainText("₹2,600");
  await money.getByLabel("Payment amount (₹)").fill("3000");
  await money.getByRole("button", { name: "Record payment" }).click();
  await expect(money.getByRole("status")).toContainText("₹400 more than what is due");
  await money.getByLabel("Record any extra as an advance").check();
  await money.getByRole("button", { name: "Record payment" }).click();
  await expect(money.getByRole("row", { name: /Status/ })).toContainText("Paid in advance");
  await money.getByRole("button", { name: /Reverse payment of ₹3,000/ }).click();
  await page.getByRole("button", { name: "Yes, reverse it" }).click();
  await expect(money.getByRole("row", { name: /Status/ })).toContainText("Partly paid");

  // Editing: the room is taken on the booked dates by this very booking, so it is still offered; others' are not.
  const edit = page.getByRole("form", { name: "Edit booking" });
  await edit.getByLabel("Address").fill("MG Road");
  // A second guest, then make them the main guest (who is on the bill).
  // An ID photo taken offline waits on the device, and only with the guest's consent.
  const png = await sharp({ create: { width: 64, height: 40, channels: 3, background: "#336699" } }).png().toBuffer();
  await edit.getByLabel(/take them with the camera/).setInputFiles({ name: "id.png", mimeType: "image/png", buffer: png });
  await expect(edit.getByText(/ID photos: 2 of 2/)).toBeVisible(); // the one given with the booking, and this one
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("alert")).toContainText("agrees to the ID photo being kept, or remove the photo"); // refused without consent
  await edit.getByLabel(/The guest agrees to the ID photo/).first().check();
  await edit.getByRole("button", { name: "Add another guest" }).click();
  await edit.getByLabel("Guest 2 guest name").fill("Meena Kumar");
  await edit.getByLabel("Guest 2 phone").fill("90000 11111");
  await edit.getByLabel("Main guest: guest 2").check();
  // The main guest needs an ID: type, number and a photo (the first guest's two photos are already there).
  await edit.getByLabel("Guest 2 id type").selectOption({ label: "Aadhaar" });
  await edit.getByLabel("Guest 2 id number").fill("987654321098");
  await edit.getByLabel("Guest 2 the guest agrees to the ID photo being kept").check();
  await edit.locator('input[type="file"]').last().setInputFiles({ name: "id2.png", mimeType: "image/png", buffer: png });
  await edit.getByLabel("Checkout date").fill("2031-05-13");
  await expect(edit.getByRole("row", { name: /Amount to pay/ })).toContainText("₹5,400"); // the agreed 1800 carries to the added night
  // A foreign guest: the passport and visa details of Form C become required, and can be entered offline.
  await edit.getByLabel("Guest 2 nationality").fill("French");
  await expect(edit.getByText("does not file Form C").first()).toBeVisible();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("alert")).toContainText("date of birth");
  const formC: [string, string][] = [
    ["Guest 2 date of birth (required)", "1990-02-03"], ["Guest 2 permanent address abroad (required)", "5 Rue Cler, Paris"],
    ["Guest 2 passport number (required)", "FR998877"], ["Guest 2 passport issue date (required)", "2021-01-02"],
    ["Guest 2 passport expiry date (required)", "2031-01-01"], ["Guest 2 passport place of issue (required)", "Paris"],
    ["Guest 2 visa number (required)", "V12345"], ["Guest 2 visa type (required)", "Tourist"], ["Guest 2 visa expiry date (required)", "2031-12-31"],
    ["Guest 2 date of arrival in India (required)", "2031-05-10"], ["Guest 2 port of arrival in India (required)", "Mumbai"], ["Guest 2 purpose of visit (required)", "Tourism"],
  ];
  for (const [name, value] of formC) await edit.getByLabel(new RegExp(`^${name.replace(/[()]/g, "\\$&")}$`, "i")).fill(value);
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(list).toContainText("3 nights");
  await expect(list.getByText("Meena Kumar", { exact: true })).toBeVisible(); // the main guest is shown on the booking

  // Extending: the added night uses the room's current price, earlier nights keep theirs.
  await list.getByRole("button", { name: "Open Meena Kumar" }).click();
  const stayChanges = page.getByRole("region", { name: "Extend or change room" });
  await stayChanges.getByLabel("New checkout date").fill("2031-05-14");
  await stayChanges.getByRole("button", { name: "Extend in room 101" }).click();
  await expect(stayChanges.getByRole("status")).toContainText("Extended to 2031-05-14");
  await page.getByRole("form", { name: "Edit booking" }).getByRole("button", { name: "Cancel" }).click();
  await expect(list).toContainText("4 nights");

  // The bill is prepared on the device. This hotel is not GST registered, so there is no GST box and no GST.
  await list.getByRole("button", { name: "Open Meena Kumar" }).click();
  const billPanel = page.getByRole("region", { name: "Bill", exact: true });
  await billPanel.getByRole("button", { name: "Prepare bill" }).click();
  await expect(billPanel.getByRole("heading", { name: "Bill (draft)" })).toBeVisible();
  await expect(billPanel.getByRole("row", { name: /Bill total/ })).toContainText("₹");
  await expect(billPanel.getByLabel("Charge GST on this bill")).toHaveCount(0);
  await expect(billPanel.getByRole("row", { name: /CGST/ })).toHaveCount(0);
  await page.getByRole("form", { name: "Edit booking" }).getByRole("button", { name: "Cancel" }).click();

  // A second booking cannot choose the taken room.
  await list.getByRole("button", { name: "New booking" }).click();
  const second = page.getByRole("form", { name: "New booking" });
  await second.getByLabel("Check-in date").fill("2031-05-11");
  await second.getByLabel("Checkout date").fill("2031-05-12");
  await expect(second.getByRole("option", { name: "Room 101" })).toHaveCount(0);
  await expect(second.getByText("No room is free on these dates.")).toBeVisible();
  // A returning guest of this hotel can be found and reused, offline.
  await second.getByLabel("Find a returning guest").fill("ravi");
  await second.getByRole("button", { name: "Use Ravi Kumar" }).click();
  await expect(second.getByLabel("Guest name")).toHaveValue("Ravi Kumar");
  await second.getByRole("button", { name: "Cancel" }).click();

  // The calendar: the booking spans its nights, an empty night opens the form with room and date filled in.
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  const grid = page.getByRole("region", { name: "Calendar grid" });
  await expect(page.getByText("Last synced")).toBeVisible();
  await expect(page.getByRole("combobox", { name: /Room type/ })).toBeVisible();
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  await grid.getByRole("button", { name: /^Book room 101 on / }).first().click();
  const fromCalendar = page.getByRole("form", { name: "New booking" });
  await expect(fromCalendar.getByLabel(/Room \(only/)).not.toHaveValue("");
  await expect(fromCalendar.getByLabel("Check-in date")).toHaveValue(today);
  await fromCalendar.getByLabel("Guest name").fill("Walk In");
  await fromCalendar.getByLabel("Phone").fill("9");
  await fillGuestId(fromCalendar);
  await fromCalendar.getByRole("button", { name: "Save booking" }).click();
  await expect(grid).toBeVisible();

  // Today: arrives, checks in, then checks out; money still due must be confirmed first.
  await page.getByRole("navigation", { name: "Front desk" }).getByRole("button", { name: "Today", exact: true }).click();
  const todayView = page.getByRole("region", { name: "Today" });
  await expect(todayView.getByText("Walk In", { exact: true })).toBeVisible();
  await todayView.getByRole("button", { name: "Check in Walk In" }).click();
  await expect(todayView.getByRole("heading", { name: "Staying (1)" })).toBeVisible();
  await todayView.getByRole("button", { name: /Check out Walk In/ }).click();
  const leaving = page.getByRole("region", { name: "Check out Walk In" });
  await expect(leaving.getByRole("row", { name: /Still due/ })).toContainText("₹2,000");
  await leaving.getByRole("button", { name: "Confirm checkout" }).click();
  await expect(leaving.getByRole("alert")).toContainText("₹2,000 is still due");
  await leaving.getByLabel("Check out although money is still due").check();
  await leaving.getByRole("button", { name: "Confirm checkout" }).click();
  await expect(todayView.getByRole("heading", { name: "Staying (0)" })).toBeVisible();
  await page.getByRole("button", { name: "Calendar", exact: true }).click();

  // Cancelling needs a reason and frees the room at once.
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await list.getByRole("button", { name: "New booking" }).click();
  const doomed = page.getByRole("form", { name: "New booking" });
  await doomed.getByLabel("Guest name").fill("Cancel Me");
  await doomed.getByLabel("Phone").fill("8");
  await doomed.getByLabel("Check-in date").fill("2031-06-01");
  await doomed.getByLabel("Checkout date").fill("2031-06-03");
  await doomed.getByLabel(/Room \(only/).selectOption({ label: "Room 101" });
  await fillGuestId(doomed);
  await doomed.getByRole("button", { name: "Save booking" }).click();
  await list.getByRole("button", { name: "Open Cancel Me" }).click();
  const cancel = page.getByRole("region", { name: "Cancel booking" });
  await cancel.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(cancel.getByRole("status")).toContainText("Give a reason");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await cancel.getByLabel("Reason").fill("Plans changed");
  await cancel.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(page.getByRole("region", { name: "Cancel booking" })).toHaveCount(0); // no longer cancellable
  await page.getByRole("form", { name: "Edit booking" }).getByRole("button", { name: "Cancel" }).click();
  await expect(list.getByRole("row", { name: /Cancel Me/ })).toContainText("Cancelled");
  await list.getByRole("button", { name: "New booking" }).click();
  const again = page.getByRole("form", { name: "New booking" });
  await again.getByLabel("Check-in date").fill("2031-06-01");
  await again.getByLabel("Checkout date").fill("2031-06-03");
  await expect(again.getByRole("option", { name: "Room 101" })).toHaveCount(1); // free again
  await again.getByRole("button", { name: "Cancel" }).click();

  // A room under repair: the bookings it affects are listed, and the room cannot be booked for those nights.
  await page.getByRole("button", { name: "Room status", exact: true }).click();
  const housekeeping = page.getByRole("region", { name: "Housekeeping" });
  await expect(housekeeping.getByRole("article", { name: "Room 101" })).toContainText("Dirty"); // turned dirty when Walk In checked out
  await housekeeping.getByRole("button", { name: "Mark room 101 clean" }).click();
  await expect(housekeeping.getByRole("article", { name: "Room 101" })).toContainText("Clean");
  await housekeeping.getByRole("button", { name: "Mark room 101 under repair" }).click();
  const repair = page.getByRole("form", { name: "Repair of room 101" });
  await repair.getByLabel("First night it cannot be booked").fill("2031-05-11");
  await repair.getByLabel("Expected to be ready on").fill("2031-05-12");
  await expect(repair.getByRole("alert")).toContainText("Meena Kumar");
  await repair.getByRole("button", { name: "Mark under repair" }).click();
  await expect(housekeeping.getByRole("article", { name: "Room 101" })).toContainText("Under repair");
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await list.getByRole("button", { name: "New booking" }).click();
  const blocked = page.getByRole("form", { name: "New booking" });
  await blocked.getByLabel("Check-in date").fill("2031-08-01");
  await blocked.getByLabel("Checkout date").fill("2031-08-02");
  await expect(blocked.getByRole("option", { name: "Room 101" })).toHaveCount(1); // free outside the repair
  await blocked.getByLabel("Check-in date").fill("2031-05-11");
  await blocked.getByLabel("Checkout date").fill("2031-05-12");
  await expect(blocked.getByRole("option", { name: "Room 101" })).toHaveCount(0);
  await blocked.getByRole("button", { name: "Cancel" }).click();

  // Back online, the booking reaches the server and is confirmed.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Bookings", exact: true }).click();
  await expect(list).not.toContainText("Not confirmed yet", { timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Needs attention" })).toHaveCount(0); // the guests and bookings were all accepted
});
