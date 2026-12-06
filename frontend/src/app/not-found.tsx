import Link from "next/link";

// Any unknown address. Plain server-rendered text (the app's translations load in the browser).
export default function NotFound() {
  return (
    <main className="not-found">
      <h1>Page not found</h1>
      <p>This page doesn’t exist or has moved.</p>
      <Link href="/">Go to NoteSpark</Link>
    </main>
  );
}
