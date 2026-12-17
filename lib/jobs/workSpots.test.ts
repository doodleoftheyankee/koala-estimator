// Where a line of work goes on the field tech sheet's house drawing (lib/jobs/workSpots.ts): the
// wording of real tickets and proposals (made-up jobs), any case and spacing, and conservative: a line
// that does not say where stays off the drawing.
import { describe, expect, it } from 'vitest';
import { SPOT_LABELS, WORK_SPOTS, workSpot, type WorkSpot } from './workSpots';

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

  it('never reads a place out of part of a word', () => {
    expect(workSpot('Upstairs hallway')).toBeNull();
    expect(workSpot('Trim work')).toBeNull();
    expect(workSpot('Prim and paint the walls')).toBe('walls');
    expect(workSpot('Fanfare')).toBeNull();
  });

  it('labels every spot', () => {
    for (const s of WORK_SPOTS) expect(SPOT_LABELS[s]).toMatch(/^[A-Z][a-z ]+$/);
    expect(SPOT_LABELS.attic).toBe('Attic insulation');
    expect(SPOT_LABELS.air_sealing).toBe('Air sealing');
    expect(SPOT_LABELS.rim_joist).toBe('Rim joists');
    expect(SPOT_LABELS.attic_stairs).toBe('Attic stairs');
    expect(SPOT_LABELS.bath_fan).toBe('Bath fans');
    expect(SPOT_LABELS.baffles).toBe('Baffles');
  });
});
