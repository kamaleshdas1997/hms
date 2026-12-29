import { SkeletonList } from "@/components/skeleton";

export default function Loading() {
  return <SkeletonList bare action={false} filters rows={8} columns={3} label="Opening the history…" />;
}
