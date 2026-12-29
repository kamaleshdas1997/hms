import { SkeletonCards } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonCards bare count={2} label="Opening your plan…" />;
}
