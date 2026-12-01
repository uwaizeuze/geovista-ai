import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, hashPassword, isSessionSigningConfigured, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const registerSchema = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(6).max(128),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  if (!isSessionSigningConfigured()) {
    return NextResponse.json({ error: "Registration is unavailable" }, { status: 503 });
  }
  const ip = clientRateIdentifier(request.headers);
  const rl = checkRateLimit(`register:${ip}`, 12);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { data: body, oversized } = await readBoundedJson(request, 16384);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid registration input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  if (db.findUserByEmail(parsed.data.email)) {
    return NextResponse.json({ error: "Account already exists for this email" }, { status: 409 });
  }

  const user = db.createUser({
    email: parsed.data.email,
    name: parsed.data.name,
    passwordHash: hashPassword(parsed.data.password),
    role: "user",
  });
  await setSessionCookie(user);

  return NextResponse.json(
    {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    },
    { status: 201 }
  );
}
