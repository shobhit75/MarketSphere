import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

// Local/CI environments may intentionally omit Clerk credentials. In that
// setup the login page renders its setup-required state; do not let the
// optional auth proxy turn every storefront request into a 500.
const clerkHandler =
  process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
    ? clerkMiddleware()
    : null;

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!clerkHandler) return NextResponse.next();
  return clerkHandler(request, event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
