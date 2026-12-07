import Link from "next/link";
export default function NotFound() {
  return (
    <div className="panel max-w-lg">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="mt-2 text-muted">The page you&apos;re looking for has moved or never existed.</p>
      <Link href="/" className="btn-primary mt-4">Back to the store</Link>
    </div>
  );
}
