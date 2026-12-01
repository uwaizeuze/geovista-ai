import { type NextRequest, NextResponse } from "next/server";
import { hasTrustedMutationOrigin } from "@/lib/auth/request";
import { clearSessionCookie } from "@/lib/auth/session";

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
