import { SkeletonForm } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonForm fields={8} bare label="Opening default permissions…" />;
}
