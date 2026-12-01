import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { DEVELOPMENT_ADMIN_PASSWORD, DEVELOPMENT_EXPLORER_PASSWORD, isProductionRuntime } from "@/lib/config/env";
import { checkRateLimit, isSessionSigningConfigured, setSessionCookie, verifyPassword } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4).max(128),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  if (!isSessionSigningConfigured()) {
    return NextResponse.json({ error: "Sign-in is unavailable" }, { status: 503 });
  }
  const ip = clientRateIdentifier(request.headers);
  const rl = checkRateLimit(`login:${ip}`, 20);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many login attempts" }, { status: 429 });
  }

  const { data: body, oversized } = await readBoundedJson(request, 16384);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email or password format" }, { status: 400 });
  }

  const user = getDb().findUserByEmail(parsed.data.email);
  const password = parsed.data.password;
  const usesDevelopmentCredentials = isProductionRuntime() && (
    (user?.role === "admin" && password === DEVELOPMENT_ADMIN_PASSWORD) ||
    (user?.id === "user-explorer-01" && password === DEVELOPMENT_EXPLORER_PASSWORD)
  );
  if (!user || usesDevelopmentCredentials || !verifyPassword(password, user.passwordHash)) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  await setSessionCookie(user);
  return NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
  });
}
