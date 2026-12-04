import { describe, expect, it } from "vitest";
import { contactsFor, isUrgentSafetyIntent, safetyIntent } from "./emergency";
const now = new Date("2026-11-30T12:00:00Z");
describe("emergency directory",()=>{
  it("requires a country and excludes expired records",()=>{
    expect(contactsFor({},now)).toEqual([]);
    expect(contactsFor({countryCode:"IN"},new Date("2027-03-01"))).toEqual([]);
  });
  it("keeps national and local coverage separate",()=>{
    const area={countryCode:"IN",state:"Jammu & Kashmir",city:"Srinagar",name:"Rainawari"};
    expect(contactsFor(area,now).map(c=>c.name)).toContain("SMHS Hospital");
    expect(contactsFor({...area,city:"Gulmarg"},now).map(c=>c.name)).not.toContain("SMHS Hospital");
    expect(contactsFor({countryCode:"US",city:"Srinagar"},now).map(c=>c.number)).toEqual(["911"]);
  });
  it("recognises urgent phrases before contacting a model",()=>{
    for(const query of ["My car broke down near Gulmarg","I need an ambulance","I'm lost in Srinagar","help me share my location","call police","I need a hospital"]) expect(safetyIntent.test(query)).toBe(true);
    for(const query of ["My car broke down near Gulmarg","I need an ambulance","I'm lost in Srinagar","help me share my location"]) expect(isUrgentSafetyIntent(query)).toBe(true);
  });
  it("does not hijack place Ask AI queries mentioning hospital or police to SOS",()=>{
    for (const query of [
      "What can you tell me about Khyber Medical Institute hospital and what’s nearby?",
      "Where is SMHS Hospital located?",
      "Traffic near Lal Bazar Police Station",
      "Find nearby hospitals and verified emergency contact numbers.",
    ]) {
      expect(isUrgentSafetyIntent(query)).toBe(false);
    }
  });
});
