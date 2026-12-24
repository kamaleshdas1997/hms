export function formatDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone }).format(date);
}

export function formatPlanPrice(pricePaise: number | null): string {
  if (pricePaise === null) return "Custom price";
  if (pricePaise === 0) return "Free";
  const rupees = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: pricePaise % 100 === 0 ? 0 : 2,
  }).format(pricePaise / 100);
  return `${rupees} per month`;
}
