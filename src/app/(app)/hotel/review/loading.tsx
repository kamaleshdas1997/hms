import { SkeletonList } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonList bare action={false} columns={4} label="Opening held changes…" />;
}
