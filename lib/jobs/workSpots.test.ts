// Where a line of work goes on the field tech sheet's house drawing (lib/jobs/workSpots.ts): the
// wording of real tickets and proposals (made-up jobs), any case and spacing, and conservative: a line
// that does not say where stays off the drawing.
import { describe, expect, it } from 'vitest';
import { PLACE_LABELS, SPOT_LABELS, WORK_SPOTS, isAirSealing, spotTitle, workSpot, type WorkSpot } from './workSpots';

const cases: Array<[string, string | null, WorkSpot | null]> = [
  // The approved design's wording.
  ['Blown-in fiberglass in the attic', null, 'attic'],
  ['Whole-home air sealing', null, 'air_sealing'],
  ['Closed-cell foam on the basement rim joists', null, 'rim_joist'],
  ['Insulated attic stair cover', null, 'attic_stairs'],
  ['Bath fans vented outside', null, 'bath_fan'],
  ['Attic baffles at the eaves', null, 'baffles'],
  // The same, as a ticket says it: the part, then what to do.
  ['Fiberglass', 'Blow fiberglass to R-49, adding about R-30 over the existing insulation.', 'attic'],
  ['Home Air Sealing', 'Single component foam at rim joists, top plates, HVAC boots, wiring and lights. Blower door assisted.', 'air_sealing'],
  ['Closed Cell 2" LP', 'Closed-cell SPF, about 2 in. average depth (about R-14), basement rim joists.', 'rim_joist'],
  ['Attic-Hatch Master', 'Install the zippered stair cover; foam-seal around the attic ladder if needed.', 'attic_stairs'],
  ['Sales', 'Vent two bath fans to the back soffit through insulated duct.', 'bath_fan'],
  ['Sales', 'Baffle the attic space at the eaves for proper airflow.', 'baffles'],
  // The sample proposal's lines (ServiceMinder).
  ['Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT', 'attic'],
  ['Insulation Removal and Disposal', 'Remove and dispose of the old attic insulation 1050SQFT', 'attic'],
  ['Home Air Sealing', 'Seal the attic bypasses and top plates', 'air_sealing'],
  ['Sales', 'Baffle attic space at the eaves', 'baffles'],
  ['Closed Cell 2" LP', 'Closed cell foam on the basement rim joists 130LNFT', 'rim_joist'],
  ['Closed Cell 2" LP', 'Closed cell foam on the crawl space walls 210SQFT', 'crawl_space'],
  ['Bath Fan Vent', 'Bath fan vent run to the outside', 'bath_fan'],
  ['Garage Ceiling Batts', 'Batts over the garage 300SQFT', 'garage'],
  ['Spray Foam Walls', 'Garage walls 300SQFT', 'garage'],
  ['Cellulose', 'Garage attic 600SQFT', 'garage'],
  ['Home Air Sealing', 'Seal the attic floor', 'air_sealing'],
  ['Fiberglass', 'Attic 800SQFT', 'attic'],
  // The other places on the drawing.
  ['Open Cell 5.5" Wall', null, 'walls'],
  ['Dense pack cellulose', 'Exterior walls of the addition, drill and fill', 'walls'],
  ['Batts', 'Knee walls of the bonus room', 'kneewall'],
  ['Kneewall insulation', null, 'kneewall'],
  ['Crawlspace vapor barrier', null, 'crawl_space'],
  ['Closed cell foam', 'Foundation walls 2 in.', 'basement_walls'],
  ['Basement wall insulation', null, 'basement_walls'],
  ['Rim joist', null, 'rim_joist'],
  ['Air Sealing', null, 'air_sealing'],
  // A Koala quote's line: the product, the area and its type.
  ['Air sealing Main attic Attic', 'Air seal the attic floor', 'air_sealing'],
  ['Blown fiberglass Main attic Attic', 'Fiberglass to R-49 (16 in)', 'attic'],
  ['Closed-cell spray foam Basement rim Rim joist', 'Closed-cell 2 in', 'rim_joist'],
  ['Removal of old insulation Attic Attic', 'Remove the old insulation', 'attic'],
  // Not said where: stays off the drawing.
  ['Fiberglass', null, null],
  ['Closed Cell 2" LP', null, null],
  ['Insulation Removal and Disposal', null, null],
  ['Insulation Removal and Disposal', 'Remove the old insulation 1050SQFT', null],
  ['Sales', null, null],
  ['Tax Credit Paperwork', null, null],
  ['Installer Labor', 'Crew of 2', null],
  ['Blower Door Test', null, null],
  ['Batts', 'R-30', null],
  ['', '', null],
  ['Item', null, null],
];

describe('workSpot', () => {
  it.each(cases)('%s / %s -> %s', (part, words, spot) => {
    expect(workSpot(part, words)).toBe(spot);
  });

  it('reads any case, spacing, hyphens and joined words alike', () => {
    expect(workSpot('  BLOWN-IN   Fiberglass IN THE ATTIC ')).toBe('attic');
    expect(workSpot('blown in fiberglass in the attic')).toBe('attic');
    expect(workSpot('WHOLE HOME AIR-SEALING')).toBe('air_sealing');
    expect(workSpot('Airseal the attic')).toBe('air_sealing');
    expect(workSpot('Closed cell on the RIM-JOISTS')).toBe('rim_joist');
    expect(workSpot('rimjoist')).toBe('rim_joist');
    expect(workSpot('CRAWL\u00a0SPACE walls')).toBe('crawl_space');
    expect(workSpot('Knee-wall')).toBe('kneewall');
    expect(workSpot('Attic\tstairs')).toBe('attic_stairs');
    expect(workSpot('Bathroom   fan')).toBe('bath_fan');
    expect(workSpot('Insulated attic stair cover')).toBe(workSpot('insulated ATTIC stair-cover'));
  });

  it('takes the most particular place when a line names two (the crawl space walls, the basement rim joists, the attic baffles)', () => {
    expect(workSpot('Closed cell foam', 'basement rim joists and the crawl space walls')).toBe('crawl_space');
    expect(workSpot('Fiberglass', 'Attic over the garage')).toBe('garage');
    expect(workSpot('Attic stairs', 'Weatherstrip the attic hatch')).toBe('attic_stairs');
    expect(workSpot('Attic', 'Air seal the bypasses')).toBe('air_sealing');
  });

  it("takes the line's subject, never a word in passing: an insulation line is the place it insulates, not the hatch, the bath fans, the baffles or the air sealing it mentions", () => {
    expect(workSpot('Fiberglass', 'Install baffles, blow fiberglass to R-49 and insulate the attic hatch 1050SQFT')).toBe('attic');
    expect(workSpot('Fiberglass', 'Blow R-49 cellulose over the attic floor, cover the bath fan housings')).toBe('attic');
    expect(workSpot('Fiberglass', 'Air seal top plates then blow R-49 fiberglass in the attic')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Blown in R-49; weatherstrip the hatch')).toBe('attic');
    // Two plain places: the first named (only a compound, "garage walls", says which is particular).
    expect(workSpot('Fiberglass', 'Attic floor 1000SQFT; do not touch the walls')).toBe('attic');
    // Air sealing somewhere other than the attic floor is that place's.
    expect(workSpot('Home Air Sealing', 'Air seal the basement rim joists')).toBe('rim_joist');
    expect(workSpot('Home Air Sealing', 'Air seal the crawl space')).toBe('crawl_space');
    expect(workSpot('Air sealing Basement rim Rim joist', 'Air seal the rim joists')).toBe('rim_joist');
    // A place the drawing does not have stays off it (never the walls of dense pack, never the basement walls).
    expect(workSpot('Dense pack cellulose', 'Cathedral ceiling, dense pack 400SQFT')).toBeNull();
    expect(workSpot('Basement ceiling batts')).toBeNull();
    // An insulation line naming no place but a feature: the feature.
    expect(workSpot('Batts', 'Insulate the hatch cover')).toBe('attic_stairs');
    // The line's own feature still wins when it is the subject.
    expect(workSpot('Sales', 'Vent two bath fans to the back soffit through insulated duct.')).toBe('bath_fan');
    expect(workSpot('Attic-Hatch Master', 'Install the zippered stair cover; foam-seal around the attic ladder and the attic floor if needed.')).toBe('attic_stairs');
  });

  it('a hatch or an access is the attic stairs only at the attic: one to the crawl space, the basement or a bulkhead is that place, or off the drawing', () => {
    expect(workSpot('Crawl Space Hatch Cover')).toBe('crawl_space');
    expect(workSpot('Sales', 'Insulated crawl space access hatch cover')).toBe('crawl_space');
    expect(workSpot('Basement Hatch', 'Weatherstrip the bulkhead hatch')).toBeNull();
    expect(workSpot('Sales', 'Weatherstrip the bulkhead hatch')).toBeNull();
    // At the attic, or naming no other place: the attic stairs, as before.
    expect(workSpot('Garage attic hatch')).toBe('attic_stairs');
    expect(workSpot('Sales', 'Weatherstrip the hatch')).toBe('attic_stairs');
    expect(workSpot('Attic stairs', 'Weatherstrip the attic hatch')).toBe('attic_stairs');
  });

  it('stairs are the attic stairs only with the attic, a pull-down or a ladder; a stairway wall is a wall', () => {
    expect(workSpot('Stairway Wall', 'Insulate the stairway wall to the attic')).toBe('walls');
    expect(workSpot('Basement Stairs Wall Insulation')).toBe('basement_walls');
    expect(workSpot('Sales', 'Weatherstrip the door at the top of the basement stairs')).toBeNull();
    expect(workSpot('Stairs')).toBeNull();
    expect(workSpot('Pull-down stairs', 'Insulated cover')).toBe('attic_stairs');
    expect(workSpot('Sales', 'Zippered stair cover')).toBe('attic_stairs');
    expect(workSpot('Sales', 'Weatherstrip the stairs to the attic')).toBe('attic_stairs');
  });

  it('a dryer, range hood or kitchen exhaust is never the bath fans', () => {
    expect(workSpot('Dryer Exhaust Duct', 'Replace dryer exhaust duct to exterior')).toBeNull();
    expect(workSpot('Kitchen Exhaust Vent', 'Extend range hood exhaust vent')).toBeNull();
    expect(workSpot('Sales', 'Vent the range hood exhaust fan outside')).toBeNull();
    // A line of both is still the bath fans'; an exhaust fan with nothing else said is a bath fan.
    expect(workSpot('Sales', 'Vent the bath fan and the dryer to the outside')).toBe('bath_fan');
    expect(workSpot('Exhaust fan', 'Vent to the soffit')).toBe('bath_fan');
    // A roof hood is where a bath fan vents to: still the bath fans.
    expect(workSpot('Sales', 'Vent the exhaust fan to a roof hood')).toBe('bath_fan');
  });

  it('insulation that names no place is never the feature it mentions in passing: only the one it insulates', () => {
    expect(workSpot('Fiberglass Batts', 'R-38 batts with baffles 1050SQFT')).toBeNull();
    expect(workSpot('Fiberglass', 'R-49 1050 sq ft, baffles included')).toBeNull();
    expect(workSpot('Batts', 'R-30 plus the bath fan covers')).toBeNull();
    // Insulating the feature itself: the feature.
    expect(workSpot('Batts', 'Insulate the hatch cover')).toBe('attic_stairs');
    expect(workSpot('Fiberglass Batts', 'Insulate the hatch cover with R-38 batts')).toBe('attic_stairs');
  });

  it('the basement with no walls named is off the drawing (never the basement walls)', () => {
    expect(workSpot('Sales', 'Install a dehumidifier in the basement')).toBeNull();
    expect(workSpot('Sales', 'Seal the supply and return ducts in the basement')).toBeNull();
    expect(workSpot('Closed cell foam', 'Basement 400SQFT, walls 2 in')).toBe('basement_walls');
    expect(workSpot('Spray Foam Walls', 'Basement 300SQFT')).toBe('basement_walls');
  });

  it("takes the place from the line's subject (its part, then the clause that says the work), never from a place said in passing", () => {
    // A place in a clause that leaves it out, or says how to get in, is not where the work is.
    expect(workSpot('Attic Insulation', 'R-49 cellulose, approx 1200 sq ft, garage attic not included')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Blow R-49 in attic; work from the garage attic access')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Blow R-49 cellulose. Attic access is in the garage')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Blow R-49, crawlspace not included')).toBe('attic');
    expect(workSpot('Wall Insulation', 'Dense pack exterior walls; enter through basement')).toBe('walls');
    expect(workSpot('Attic Insulation', 'Blow R-49 in attic. Keep basement door closed (dog)')).toBe('attic');
    // A place in a later clause that does not say which attic or walls the part's are.
    expect(workSpot('Attic Insulation', 'Tight attic, crawl to the eaves')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Attic above kneewalls: blow R-49')).toBe('attic');
    expect(workSpot('Wall Insulation', 'Dense pack exterior walls, garage side too')).toBe('walls');
    // A part that names no place: the clause that says the work first, a later one only to say which.
    expect(workSpot('Fiberglass', 'Blow R-49 in the attic, garage side too')).toBe('attic');
    expect(workSpot('Sales', 'Blow R-49 in the attic through the garage access')).toBe('attic');
    expect(workSpot('Sales', 'Blow R-49, crawl to the eaves')).toBe('attic');
    expect(workSpot('Fiberglass', 'Blow R-49; garage attic not included')).toBe('attic');
    expect(workSpot('Sales', 'Weatherstrip the hatch; access from the garage')).toBe('attic_stairs');
    expect(workSpot('Home Air Sealing', 'Air seal the basement rim joists; access through the attic')).toBe('rim_joist');
    // Still: a particular place that says which (named with it, or in the part), and the clause that says the work.
    expect(workSpot('Spray Foam Walls', 'Garage walls 300SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Blow R-49 in the attic over the garage')).toBe('garage');
    expect(workSpot('Wall Insulation', 'Crawl space walls 210SQFT')).toBe('crawl_space');
    expect(workSpot('Wall Insulation', 'Knee walls of the bonus room')).toBe('kneewall');
    expect(workSpot('Basement Insulation', 'Closed cell foam on the rim joists 130LNFT')).toBe('rim_joist');
    expect(workSpot('Basement Insulation', 'Closed cell foam on the walls 400SQFT')).toBe('basement_walls');
    expect(workSpot('Basement Ceiling Batts', 'Garage side too')).toBeNull();
    expect(workSpot('Garage Ceiling Batts', 'R-30; attic not included')).toBe('garage');
    expect(workSpot('Sales', 'Insulated crawl space access hatch cover')).toBe('crawl_space');
    expect(workSpot('Sales', 'Vapor barrier in the crawl')).toBe('crawl_space');
  });

  it('never reads a place out of part of a word', () => {
    expect(workSpot('Upstairs hallway')).toBeNull();
    expect(workSpot('Trim work')).toBeNull();
    expect(workSpot('Prim and paint the walls')).toBe('walls');
    expect(workSpot('Fanfare')).toBeNull();
  });

  it("names a line by its spot only when the spot's name says what the work is", () => {
    expect(spotTitle('Sales', 'Vent two bath fans to the back soffit')).toBe('Bath fans');
    expect(spotTitle('Sales', 'Baffle the attic space at the eaves')).toBe('Baffles');
    expect(spotTitle('Sales', 'Zippered stair cover')).toBe('Attic stairs');
    expect(spotTitle('Sales', 'Air seal the attic floor')).toBe('Air sealing');
    expect(spotTitle('Sales', 'Blow R-49 fiberglass in the attic')).toBe('Attic insulation');
    // The attic's name says insulating it: never taking it out, ducts, a fan or a cleanup there.
    expect(spotTitle('Sales', 'Remove the old insulation from the attic')).toBeNull();
    expect(spotTitle('Sales', 'Seal the attic ductwork with mastic')).toBeNull();
    expect(spotTitle('Sales', 'Install a solar attic fan')).toBeNull();
    expect(spotTitle('Sales', 'Rodent cleanup and sanitize the attic')).toBeNull();
    // A feature insulated, or at another place; a place's name, which says no work.
    expect(spotTitle('Sales', 'Insulate the hatch cover')).toBeNull();
    expect(spotTitle('Sales', 'Insulated crawl space access hatch cover')).toBeNull();
    expect(spotTitle('Sales', 'Air seal the basement rim joists')).toBeNull();
    expect(spotTitle('Sales', 'Closed cell foam on the basement rim joists')).toBeNull();
    expect(spotTitle('Sales', 'Install a dehumidifier in the basement')).toBeNull();
    expect(spotTitle('Sales', null)).toBeNull();
  });

  it('tells an air-sealing line by what it is, not by a foam it uses', () => {
    expect(isAirSealing('Home Air Sealing', 'Seal top plates and penetrations with spray foam and caulk')).toBe(true);
    expect(isAirSealing('Sales', 'Seal the bypasses with spray foam')).toBe(true);
    expect(isAirSealing('Spray Foam Walls', 'Garage walls 300SQFT')).toBe(false);
    expect(isAirSealing('Closed Cell 2" LP', 'Basement rim joists')).toBe(false);
  });

  it('labels every spot', () => {
    for (const s of WORK_SPOTS) expect(SPOT_LABELS[s]).toMatch(/^[A-Z][a-z ]+$/);
    expect(SPOT_LABELS.attic).toBe('Attic insulation');
    expect(SPOT_LABELS.air_sealing).toBe('Air sealing');
    expect(SPOT_LABELS.rim_joist).toBe('Rim joists');
    expect(SPOT_LABELS.attic_stairs).toBe('Attic stairs');
    expect(SPOT_LABELS.bath_fan).toBe('Bath fans');
    expect(SPOT_LABELS.baffles).toBe('Baffles');
    // As a place only (two lines of one part told apart): the attic is the attic, the rest as the legend.
    expect(PLACE_LABELS.attic).toBe('Attic');
    for (const s of WORK_SPOTS.filter((x) => x !== 'attic')) expect(PLACE_LABELS[s]).toBe(SPOT_LABELS[s]);
  });
});
