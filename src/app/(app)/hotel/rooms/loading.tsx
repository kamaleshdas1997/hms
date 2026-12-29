import { SkeletonList } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonList bare action columns={5} label="Opening rooms…" />;
}
