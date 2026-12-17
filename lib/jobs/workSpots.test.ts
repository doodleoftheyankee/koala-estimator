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
    // A garage attic's hatch is the garage's (review round 5).
    expect(workSpot('Garage attic hatch')).toBe('garage');
    // At the attic, or naming no other place: the attic stairs, as before.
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

  it('insulating the attic hatch, stairs or access door is the attic stairs, never "Attic insulation" (review round 4)', () => {
    const at = (words: string) => [workSpot('Sales', words), spotTitle('Sales', words)];
    expect(at('Insulate the attic hatch')).toEqual(['attic_stairs', null]);
    expect(at('Insulate the attic pull down stairs')).toEqual(['attic_stairs', null]);
    expect(at('Insulate and weatherstrip attic pull down stairs')).toEqual(['attic_stairs', null]);
    expect(at('Insulate the attic access door')).toEqual(['attic_stairs', null]);
    expect(at('Insulate the hatch in the attic')).toEqual(['attic_stairs', null]);
    // Worded the other way round, as before.
    expect(at('Attic hatch insulation')).toEqual(['attic_stairs', 'Attic stairs']);
    expect(at('Insulated attic hatch cover')).toEqual(['attic_stairs', 'Attic stairs']);
    // A feature named after the attic's insulation, not as what is insulated: still the attic.
    expect(workSpot('Fiberglass', 'Install baffles, blow fiberglass to R-49 and insulate the attic hatch 1050SQFT')).toBe('attic');
    expect(workSpot('Fiberglass', 'Blow cellulose over the attic floor around the bath fans')).toBe('attic');
    expect(workSpot('Insulation', 'Attic hatch')).toBe('attic');
  });

  it('insulating ducts or pipes in the attic is on the attic, but is not "Attic insulation" (review round 4)', () => {
    const at = (words: string) => [workSpot('Sales', words), spotTitle('Sales', words)];
    expect(at('Wrap attic ducts with R-8 insulation')).toEqual(['attic', null]);
    expect(at('Insulate the HVAC ducts in the attic')).toEqual(['attic', null]);
    expect(at('Insulate water pipes in the attic')).toEqual(['attic', null]);
    // Insulating the attic itself still is.
    expect(at('Blow R-49 fiberglass in the attic')).toEqual(['attic', 'Attic insulation']);
    expect(at('Blow R-49 in the attic, cover the bath fan housings')).toEqual(['attic', 'Attic insulation']);
    expect(spotTitle('Attic Insulation', 'Blown in R-49; weatherstrip the hatch')).toBe('Attic insulation');
  });

  it('an attic, gable, solar or power vent fan is never the bath fans (review round 4)', () => {
    const at = (part: string, words: string | null) => [workSpot(part, words), spotTitle(part, words)];
    expect(at('Sales', 'Install attic exhaust fan')).toEqual(['attic', null]);
    expect(at('Sales', 'Install solar powered attic vent fan')).toEqual(['attic', null]);
    expect(at('Sales', 'Install power vent fan in attic')).toEqual(['attic', null]);
    expect(at('Gable Vent Fan', null)).toEqual([null, null]);
    expect(at('Attic Exhaust Fan', null)).toEqual(['attic', null]);
    expect(at('Sales', 'Install a roof exhaust fan')).toEqual([null, null]);
    // A bath fan still is, however it vents.
    expect(at('Exhaust fan', 'Vent to the soffit')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Vent the exhaust fan to a roof hood')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Vent the bath fan into the attic out through the roof')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Bath Fan Vent', 'Bath fan vent run to the outside')).toEqual(['bath_fan', 'Bath fans']);
  });

  it('a place the drawing does not have (a floor over a porch, an overhang, a bay window, a belly, a flat roof, the slopes) is on no spot, whatever the material (review round 4)', () => {
    const at = (words: string) => [workSpot('Sales', words), spotTitle('Sales', words)];
    expect(at('Blow cellulose into the floor over the porch')).toEqual([null, null]);
    expect(at('Blown cellulose into enclosed overhang floor')).toEqual([null, null]);
    expect(at('Blow fiberglass into the bay window floor')).toEqual([null, null]);
    expect(at('Blow cellulose into the flat roof')).toEqual([null, null]);
    expect(at('Blow insulation into mobile home belly')).toEqual([null, null]);
    expect(at('Dense pack the floor over the porch')).toEqual([null, null]);
    expect(at('Dense pack the slopes')).toEqual([null, null]);
    expect(at('Dense pack the cantilevered floor')).toEqual([null, null]);
    expect(at('Batts in the sunroom ceiling')).toEqual([null, null]);
    // A floor of a place the drawing has is that place's.
    expect(workSpot('Sales', 'Blow R-49 over the attic floor')).toBe('attic');
    expect(workSpot('Sales', 'Blow R-49 on the floor of the attic')).toBe('attic');
    expect(workSpot('Home Air Sealing', 'Seal the attic floor')).toBe('air_sealing');
    expect(workSpot('Sales', 'Vapor barrier on the crawl space floor')).toBe('crawl_space');
    expect(workSpot('Sales', 'Batts in the floor over the garage')).toBe('garage');
    expect(workSpot('Sales', 'Dense pack the second floor walls')).toBe('walls');
    expect(workSpot('Sales', 'Dense pack the first floor exterior walls')).toBe('walls');
    expect(workSpot('Sales', 'Blow R-49 above the second floor ceiling')).toBe('attic');
    expect(workSpot('Sales', 'Blow R-49 under the floor boards')).toBe('attic');
    // A not-drawn place in passing, after the work's own place: the work's.
    expect(workSpot('Sales', 'Blow R-49 in the attic, dense pack the slopes')).toBe('attic');
  });

  it("a line naming the house's attic or walls and the garage's too is the house's; kneewalls over the garage are the kneewalls (review round 4)", () => {
    expect(workSpot('Attic Insulation', 'R-49 house attic, R-30 garage attic')).toBe('attic');
    expect(workSpot('Attic Insulation', 'Blow R-49 in attic and garage attic')).toBe('attic');
    expect(workSpot('Wall Insulation', 'Dense pack exterior walls; garage walls too')).toBe('walls');
    expect(workSpot('Wall Insulation', 'Dense pack exterior walls, garage side too')).toBe('walls');
    expect(workSpot('Sales', 'Insulate the kneewalls of the bonus room over the garage')).toBe('kneewall');
    expect(workSpot('Batts', 'Kneewalls in the room over the garage')).toBe('kneewall');
    expect(workSpot('Fiberglass Batts', 'R-13 batts in bonus room kneewalls above garage')).toBe('kneewall');
    // The line's one attic or walls the garage's: the garage, as before.
    expect(workSpot('Attic Insulation', 'Garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Cellulose', 'Garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Fiberglass', 'Attic over the garage')).toBe('garage');
    expect(workSpot('Spray Foam Walls', 'Garage walls 300SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Blow R-49 in the attic over the garage')).toBe('garage');
    expect(workSpot('Spray Foam Walls', 'Basement 300SQFT')).toBe('basement_walls');
    expect(workSpot('Closed cell foam', 'Basement 400SQFT, walls 2 in')).toBe('basement_walls');
  });

  it("once the work is said at the house's attic or walls (the part's, or its material's), a later garage attic or walls is more work beside them (review round 5)", () => {
    const at = (part: string, words: string) => [workSpot(part, words), spotTitle(part, words)];
    expect(at('Attic Insulation', 'Blow R-49 cellulose, also blow R-38 in the garage attic')).toEqual(['attic', 'Attic insulation']);
    expect(at('Attic Insulation', 'R-49 blown cellulose; garage attic to R-30')).toEqual(['attic', 'Attic insulation']);
    expect(at('Attic Insulation', 'Blow R-49 fiberglass. Garage attic R-30.')).toEqual(['attic', 'Attic insulation']);
    expect(at('Attic Insulation', 'Blown cellulose to R-49 including attic over garage')).toEqual(['attic', 'Attic insulation']);
    expect(at('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT, garage attic 300SQFT')).toEqual(['attic', 'Attic insulation']);
    expect(at('Attic Insulation', 'Blow R-49 cellulose, remove old insulation from garage attic first')[0]).toBe('attic');
    expect(workSpot('Wall Insulation', 'Dense pack cellulose, garage walls too')).toBe('walls');
    expect(workSpot('Sales', 'Dense pack 800SQFT, garage walls 300SQFT')).toBe('walls');
    // The words' first say of where is still which attic or walls they are: the garage's.
    expect(workSpot('Attic Insulation', 'Garage attic: blow R-38')).toBe('garage');
    expect(workSpot('Sales', 'Garage attic: blow R-38')).toBe('garage');
    expect(workSpot('Wall Insulation', 'Garage walls: dense pack cellulose')).toBe('garage');
    // A later clause that only says where, with no more work of its own: which attic or walls, the garage's.
    expect(workSpot('Cellulose', 'Blow R-38, garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Blow R-38, garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Wall Insulation', 'Dense pack, garage walls')).toBe('garage');
    expect(workSpot('Sales', 'Dense pack 2 in, garage walls 300SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Attic Insulation', 'Blow R-38 in the garage attic')).toBe('garage');
    expect(workSpot('Spray Foam Walls', 'Garage walls 300SQFT')).toBe('garage');
    expect(workSpot('Cellulose', 'Garage attic 600SQFT')).toBe('garage');
    expect(workSpot('Fiberglass', 'Blow R-49 in the attic over the garage')).toBe('garage');
    // "Not including" leaves a place out, as before; a place the drawing does not have is still on no spot.
    expect(workSpot('Closed cell foam', 'Rim joists not including the crawl space')).not.toBe('crawl_space');
    expect(workSpot('Sales', 'Blow cellulose, floor over the porch')).toBeNull();
    expect(workSpot('Sales', 'Dense pack, knee walls of the bonus room')).toBe('kneewall');
  });

  it("a hatch, door or stairs at another place than the house's attic is that place's: a garage attic's is the garage's (review round 5)", () => {
    const at = (part: string, words: string | null) => [workSpot(part, words), spotTitle(part, words)];
    expect(at('Garage Attic Hatch', null)).toEqual(['garage', null]);
    expect(at('Hatch', 'Insulate garage attic hatch')).toEqual(['garage', null]);
    expect(at('Sales', 'Insulated hatch cover for garage attic')).toEqual(['garage', null]);
    expect(at('Sales', 'Weatherstrip the pull-down stairs in the garage')).toEqual(['garage', null]);
    expect(at('Sales', 'Weatherstrip the kneewall attic access door')).toEqual(['kneewall', null]);
    // The house's attic, or no other place named: the attic stairs, as before.
    expect(at('Attic Hatch', 'Insulate and weatherstrip')).toEqual(['attic_stairs', 'Attic stairs']);
    expect(at('Sales', 'Weatherstrip the hatch; access from the garage')).toEqual(['attic_stairs', 'Attic stairs']);
    expect(at('Attic-Hatch Master', 'Install the zippered stair cover; foam-seal around the attic ladder and the attic floor if needed.')).toEqual(['attic_stairs', 'Attic stairs']);
    expect(at('Sales', 'Weatherstrip the stairs to the attic')).toEqual(['attic_stairs', 'Attic stairs']);
    // The house's attic hatch, in the garage ceiling: the attic stairs, as before.
    expect(at('Sales', 'Attic hatch in the garage ceiling')).toEqual(['attic_stairs', 'Attic stairs']);
    expect(at('Attic Hatch', 'In the garage ceiling')).toEqual(['attic_stairs', 'Attic stairs']);
  });

  it('an exhaust or vent fan in another room (a laundry, a mudroom, the garage, the basement) is never the bath fans (review round 5)', () => {
    const at = (part: string, words: string | null) => [workSpot(part, words), spotTitle(part, words)];
    expect(at('Exhaust Fan', 'Install exhaust fan in laundry room')).toEqual([null, null]);
    expect(at('Exhaust Fan', 'Garage exhaust fan')).toEqual(['garage', null]);
    expect(at('Exhaust Fan', 'Exhaust fan in basement')).toEqual([null, null]);
    expect(at('Vent Fan', 'Install vent fan in mudroom')).toEqual([null, null]);
    expect(at('Sales', 'Utility room exhaust fan vented outside')).toEqual([null, null]);
    expect(at('Sales', 'Vent the crawl space exhaust fan to the outside')).toEqual(['crawl_space', null]);
    // A bath named, or no room at all: the bath fans, as before.
    expect(at('Exhaust Fan', 'Vent the basement bathroom exhaust fan outside')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Exhaust fan', 'Vent to the soffit')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Vent the exhaust fan to a roof hood')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Vent the bath fan; access through the garage')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Bath Fan Vent', 'Bath fan vent run to the outside')).toEqual(['bath_fan', 'Bath fans']);
    // Where a fan vents to is not the room it is in.
    expect(at('Exhaust fan', 'Vent to the soffit over the porch roof')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Exhaust fan', 'Vent out at the rim joist')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Vent the exhaust fan out the gable on the garage side')).toEqual(['bath_fan', 'Bath fans']);
    expect(at('Sales', 'Exhaust fan vented through the garage')).toEqual(['bath_fan', 'Bath fans']);
  });

  it('tells an air-sealing line by what it is, not by a foam it uses', () => {
    expect(isAirSealing('Home Air Sealing', 'Seal top plates and penetrations with spray foam and caulk')).toBe(true);
    expect(isAirSealing('Sales', 'Seal the bypasses with spray foam')).toBe(true);
    expect(isAirSealing('Spray Foam Walls', 'Garage walls 300SQFT')).toBe(false);
    expect(isAirSealing('Closed Cell 2" LP', 'Basement rim joists')).toBe(false);
  });

  it('a line whose part is the place it is for (a quote\'s area) is on a spot only where its part or words name one: never by its material (fromMaterial: false)', () => {
    const area = { fromMaterial: false };
    // A ticket's part says nothing of where: blown is the attic's, dense pack the walls', plain air sealing the attic floor's.
    expect(workSpot('Blown Cellulose', 'Blow R-49, 1,000 sq ft')).toBe('attic');
    expect(workSpot('Warehouse mezzanine', 'Blown Fiberglass to R-30')).toBe('attic');
    expect(workSpot('Commercial area', 'Air sealing, 500 sq ft')).toBe('air_sealing');
    // A quote's area says where: a commercial area, a shop office, a warehouse mezzanine are on no spot.
    expect(workSpot('Warehouse mezzanine', 'Blown Fiberglass to R-30', area)).toBeNull();
    expect(spotTitle('Commercial area', 'Blown Fiberglass to R-30 (~12" added), 500 sq ft', area)).toBeNull();
    expect(workSpot('Shop office', 'Dense pack cellulose, 400 sq ft', area)).toBeNull();
    expect(workSpot('Commercial area', 'Air sealing, 500 sq ft', area)).toBeNull();
    // A place the area or the words name is still that place.
    expect(workSpot('Attic', 'Blown Fiberglass to R-30', area)).toBe('attic');
    expect(spotTitle('Attic', 'Blown Fiberglass to R-30', area)).toBe('Attic insulation');
    expect(workSpot('Exterior walls', 'Dense pack cellulose, 400 sq ft', area)).toBe('walls');
    expect(workSpot('Shop office', 'Blow R-38 in the attic over the office', area)).toBe('attic');
    expect(workSpot('Upstairs', 'Air sealing of top plates, penetrations and bypasses', area)).toBe('air_sealing');
    expect(workSpot('Upstairs', 'Vent the bath fans to the soffit', area)).toBe('bath_fan');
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
