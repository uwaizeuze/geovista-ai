export function isDrivingPrompt(message: string): boolean {
  if (/\b(?:itinerary|sightseeing|road trip)\b/i.test(message)) return false;
  return /\b(?:routes?|rerout\w*|directions|alternatives?|eta|drive time|driving time|travel time|fastest way|how to (?:reach|get)|how (?:long|much time))\b/i.test(message)
    || /\bfrom\s+.+?\s+to\s+\S/i.test(message);
}

export function routeEndpoints(message: string): { origin?: string; destination?: string } {
  const text = message.trim().replace(/[?.!]+$/, "").replace(/\s+(?:please|right now|today)$/i, "");
  const fromTo = text.match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i);
  if (fromTo) return { origin: fromTo[1].trim(), destination: fromTo[2].trim() };
  const toFrom = text.match(/\bto\s+(.+?)\s+from\s+(.+)$/i);
  if (toFrom) return {
    origin: toFrom[2].trim(),
    destination: toFrom[1].replace(/^(?:drive|go|get|reach)\s+(?:to\s+)?/i, "").trim(),
  };
  if (/\b(?:switch to|take|use)\s+(?:(?:an?|the)\s+)?(?:alternative|another|alternate|different)\b/i.test(text)) return {};
  const destination = text.match(/\b(?:to\s+(?:(?:drive|go|get|reach)\s+(?:to\s+)?)?|reach\s+)(.+)$/i)?.[1];
  return { destination: /^(?:there|this place|the destination)$/i.test(destination ?? "") ? undefined : destination?.trim() };
}
