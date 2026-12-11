import Link from "next/link";
import { Logo } from "@/components/Logo";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
      <Logo size={34} />
      <h1 className="font-display text-2xl font-semibold">This snapshot isn&apos;t available</h1>
      <p className="max-w-sm text-muted">The link may be mistyped, or its owner revoked it.</p>
      <Link href="/login" className="text-violet hover:text-violet-hi">Go to Glint</Link>
    </div>
  );
}
