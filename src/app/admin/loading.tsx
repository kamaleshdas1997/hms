import { SkeletonList } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonList bare columns={6} label="Opening hotels…" />;
}
