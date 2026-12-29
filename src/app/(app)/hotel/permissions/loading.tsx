import { SkeletonForm } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonForm fields={6} bare label="Opening manager permissions…" />;
}
