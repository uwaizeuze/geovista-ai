// Alternate names documented in GeoVista's seeded place records.
const localNames: Record<string, readonly string[]> = {
  "dest-jhelum-river": ["Vyeth"],
  "dest-shankaracharya": ["Takht-i-Suleiman"],
  "dest-hari-parbat": ["Koh-e-Maran"],
};

export function destinationAliases(id: string): readonly string[] {
  return localNames[id] ?? [];
}
