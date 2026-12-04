export function isDrivingPrompt(message: string): boolean {
  if (/\b(?:itinerary|sightseeing|road trip)\b/i.test(message)) return false;
  return /\b(?:routes?|rerout\w*|directions|alternatives?|eta|drive time|driving time|travel time|fastest way|how to (?:reach|get)|how (?:long|much time))\b/i.test(message)
    || /\bfrom\s+.+?\s+to\s+\S/i.test(message);
}

function cleanEndpoint(raw: string): string {
  return raw
    .replace(
      /(?:,?\s+and\s+(?:find|identify|show|list|check|discover|recommend|explore|suggest)\b.*|\s+with\s+nearby\b.*)$/i,
      ""
    )
    .replace(/\s+(?:please|right now|today)$/i, "")
    .trim();
}

export function routeEndpoints(message: string): { origin?: string; destination?: string } {
  const text = message.trim().replace(/[?.!]+$/, "").replace(/\s+(?:please|right now|today)$/i, "");
  const fromTo = text.match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i);
  if (fromTo) return { origin: cleanEndpoint(fromTo[1]), destination: cleanEndpoint(fromTo[2]) };
  const toFrom = text.match(/\bto\s+(.+?)\s+from\s+(.+)$/i);
  if (toFrom) return {
    origin: cleanEndpoint(toFrom[2]),
    destination: cleanEndpoint(toFrom[1].replace(/^(?:drive|go|get|reach)\s+(?:to\s+)?/i, "")),
  };
  if (/\b(?:switch to|take|use)\s+(?:(?:an?|the)\s+)?(?:alternative|another|alternate|different)\b/i.test(text)) return {};
  const destination = text.match(/\b(?:to\s+(?:(?:drive|go|get|reach)\s+(?:to\s+)?)?|reach\s+)(.+)$/i)?.[1];
  const cleaned = destination ? cleanEndpoint(destination) : undefined;
  return { destination: /^(?:there|this place|the destination)$/i.test(cleaned ?? "") ? undefined : cleaned };
}
