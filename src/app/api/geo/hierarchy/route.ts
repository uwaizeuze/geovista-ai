import { connection, NextResponse } from "next/server";
import { getDb } from "@/lib/db/database";

export async function GET() {
  await connection();
  const db = getDb();
  const nodes = db.getHierarchyNodes();
  const cities = db.getCities();
  return NextResponse.json({
    nodes,
    cities,
    timestamp: new Date().toISOString(),
  });
}
