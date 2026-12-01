import { connection } from "next/server";
import { directoryContacts, reviewBy, verifiedOn } from "@/lib/emergency";

export async function GET(){
  await connection();
  const contacts = directoryContacts();
  const items = contacts.map(c=>`<li><strong>${c.name}</strong> (${c.scope}) <details><summary>Show number</summary><a href="tel:${c.number}">${c.number}</a></details><a href="${c.source}">Official source</a></li>`).join("");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GeoVista emergency directory</title><main><h1>Emergency directory</h1><p>Select a service covering the location of the emergency. Calling requires compatible phone service.</p><p>Verified ${verifiedOn}. Review due ${reviewBy}.</p><ul>${items}</ul><p>Bookmark this page after saving the offline directory in SOS.</p></main></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-GeoVista-Review-By":reviewBy}});
}
