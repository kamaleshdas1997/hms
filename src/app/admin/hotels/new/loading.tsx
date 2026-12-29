import { SkeletonForm } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonForm fields={5} bare label="Opening the form…" />;
}
