# Buildings Plan

Buildings are built in a standalone **Building Lab** first: one page where buildings are generated, settings are tweaked live and the seed can be changed. Buildings don't depend on roads or blocks. Each generator takes a **footprint polygon plus parameters** and returns a building. The city can then be designed later without throwing any of this work away.

---

## Part 1: Decisions (agreed)

| # | Decision | Choice |
|---|---|---|
| 1 | **Visual style** | A style switch: the same shapes with different material sets. Start **stylized** (flat colours, clean shapes), add realistic later. |
| 2 | **Facade detail** | **Shader windows by default** (cheap, scales to thousands of buildings), **real geometry for nearby buildings** via LOD. Small buildings such as houses use real window geometry because they are cheap. |
| 3 | **How buildings are generated** | **A light grammar:** templates for the overall shape, grammar rules for facades (`Facade → Floors → Bays → Window/Door`). |
| 4 | **Variety vs. coherence** | **District style palettes** with random variation inside each. |
| 5 | **Architectural era** | **Mixed, weighted toward modern** (modern towers plus older brick mid-rise and classic houses). |
| 6 | **Footprint shapes** | **Any polygon from day one.** Real lots won't be rectangles. |
| 7 | **Interiors** | **None at first**, interior-mapping shader as a later polish. |

---

## Part 2: Architecture

```
BuildingSpec (input)           →  Generator   →  BuildingModel (data)   →  Mesher  →  Three.js meshes
- footprint polygon                (per type)      - massing volumes           (LOD 0/1/2)
- type, zone, density                              - facade descriptions
- floors / height                                  - roof elements
- style palette                                    - detail items (AC, signs, balconies)
- seed
```

- **Generators** never touch Three.js. They only produce data, which makes them easy to test and lets them run in a Web Worker later.
- **The mesher** reads the data and builds geometry for each detail level:
  - LOD0: full detail, nearby
  - LOD1: boxes with shader facades
  - LOD2: one merged box, far away
- **Style palettes** are plain data (colours, glass tint, roughness, window ratio, roof types), so the look can be adjusted without touching code.
- Geometry is merged per building into a few vertex-coloured buckets (solid / glass / water), so one building is about 3 draw calls.

```
src/
  core/                rng.ts (seeded), color.ts
  buildings/
    spec.ts            BuildingSpec / BuildingModel types
    massing/           extrude, setback, taper, twist, podium+tower, courtyard, L/U shapes
    facade/            floor/bay grammar, window patterns, ground floor, balconies
    roof/              flat+parapet, pitched, hip, gable, sawtooth, crowns, rooftop clutter
    types/             house.ts, skyscraper.ts, office.ts, mixedUse.ts, apartment.ts,
                       rowhouse.ts, warehouse.ts, factory.ts, civic/*.ts
    styles/            palettes.ts, materials.ts
    mesher/            MeshBuilder.ts, per-type meshers, LOD, merge/instancing
    shaders/           window shader, night lights, (later) interior mapping
  lab/                 Building Lab page (street of examples + GUI)
```

---

## Part 3: The generation pipeline for every building

1. **Footprint:** clean the polygon, inset it by the setback, and find its main axis (oriented bounding box) so facades line up with the street.
2. **Massing:** stack volumes: podium, then body, then setbacks or taper, then crown. Each volume is an extruded polygon with a floor range.
3. **Floors:** split each volume into floors. The ground floor is taller and the mechanical top floor is different.
4. **Facades:** split each wall into **floors × bays**, then give each bay a window pattern: ribbon, punched, curtain wall or grid. The street-facing wall gets entrances and shopfronts. Bays hidden behind another volume are skipped.
5. **Roof:** pick the roof type by building type, then scatter rooftop items (AC units, water tanks, stair housings, antennas, helipads, gardens) without overlaps.
6. **Details:** balconies, awnings, signs, fire escapes, chimneys and loading docks, all as instanced parts.
7. **Materials:** from the district style palette, plus small random shifts in hue and wear.

---

## Part 4: Building types

| Type | Massing | Facade | Roof/details | Key parameters |
|---|---|---|---|---|
| **Supertall/landmark** | Podium, tower, several setbacks, taper/twist | Curtain-wall glass | Spire, lit crown | height 250–500 m, taper, twist, number of setbacks |
| **Office tower** ✅ | Podium plus box, rounded or chamfered tower | Curtain wall or grid | Flat roof, mechanical housing, antenna | floors 20–60, corner style |
| **Mid-rise mixed-use** ✅ | Built to the lot edge, occasional upper setback | Shopfront ground floor, punched windows above | Parapet, AC units, water tank | floors 4–12, brick or modern |
| **Apartment block** ✅ | Slab, point tower or courtyard | Punched windows, balconies | Flat roof, roof garden | floors 5–25, balcony style |
| **Row house/townhouse** ✅ | Narrow joined boxes | Bay windows, stoops | Gable or flat roof, chimneys | width, colours, roof height variation |
| **Suburban house** ✅ | Main block + wing + garage, or stacked volumes | Windows, door, porch | Gable, hip, shed or flat roof | style, floors, garage, wing, porch, pool |
| **Shop/strip mall** ✅ | Wide, low box | Glass front, signs | Flat roof, big AC units | number of units, sign colours |
| **Warehouse** | Large low box | Few windows, roll-up doors | Sawtooth or flat roof, loading docks | size, number of docks |
| **Factory** | Mixed boxes | Industrial cladding | Smokestacks, tanks, pipes | number of stacks, tanks |
| **Civic** (hospital, school, stadium, station, parking garage) | One template each | Type-specific | Type-specific | template parameters |
| **Places of worship** (mosque, church, temple, gurdwara) | Prayer hall + courtyard / nave + tower | Arched windows, carved screens, stained glass | Domes, minarets, spires, bell towers, shikhara | dome count, minaret count, courtyard, style |
| **Hotel** | Tower or slab on a podium | Repetitive room windows, glazed lobby | Pool deck, lit name sign, rooftop bar | stars, height, porte-cochère, pool |
| **Industrial** (warehouse, factory) | Big sheds, sawtooth / flat roofs, annexes | Ribbed metal cladding, high strip windows, dock doors | Smokestacks, tanks, silos, pipe racks, conveyors, cranes | size, process type, stack count |

---

## Part 5: Phases

| Phase | Content | Status |
|---|---|---|
| **B0** | Building Lab setup: Vite + Three.js, OrbitControls, GUI (seed, count, style, sun), hover info, click to focus, seed in URL, WASD / Q-E movement, ground panning, zoom to cursor, street view | ✅ Done |
| **B1** | Massing core: polygon extrusion, insets, setbacks, taper, twist, podium + tower, courtyard | ✅ Convex polygon towers (setbacks, taper, twist); concave corner buildings from convex parts on angled lots |
| **B2** | Floors and facade grammar, window shader (UV cells, frames, glass), special ground floor | ✅ Done (window shader) |
| **B3** | Roofs: flat + parapet, gable, hip, sawtooth, tower crowns, rooftop clutter | ✅ Gable / hip / shed / flat, sawtooth (industrial), tower crowns + rooftop equipment, domes / spires / shikharas (worship) |
| **B4** | Modern core types: office tower, supertall, mid-rise mixed-use, apartment block (the skyline) | ✅ Done (supertall landmark added) |
| **B5** | Low-rise types: **row house ✅**, **suburban house ✅**, shop, warehouse, factory | ✅ Done (shops in retail, warehouse + factory in industrial) |
| **B6** | Style system: palettes, realistic/stylized switch, material variation, night mode with lit windows | ✅ Toy / realistic switch for vehicles, aircraft and trees; palettes and night mode were already in |
| **B7** | Details and LOD: balconies, awnings, signs, fire escapes, LOD0/1/2, merging, instancing | ✅ Three levels per chunk: near detail, far, massing |
| **B8** | Stress test: 30×30 grid of random buildings at 60 fps, set the performance budget | 🟨 Grid + benchmark built (`?stress=30&bench=20` in the Lab); the 60 fps budget still has to be measured on a real GPU |
| **B9** | Civic: hospital, clinic, primary / high school, university campus, stadium, train station, bus stand, parking garage, fire station, police station | ✅ Done |
| **B9a** | Places of worship: mosque (domes, minarets, courtyard, ablution area), church (nave, bell tower / spire, stained glass), Hindu temple (shikhara, mandapa), gurdwara (white domes, sarovar pool) | ✅ Done: 13 architectures incl. Buddhist |
| **B9b** | Hotels: business tower, resort slab with pool deck, budget roadside motel; porte-cochère drop-off, lit name sign, flags | ✅ Done |
| **B9c** | Street & public extras (small structures, placed by the city layer): parks (paths, lawns, trees, ponds, playgrounds, gazebos, fountains), plazas, bus stands / shelters, metro entrances, taxi / rickshaw stands, kiosks & newsstands, public toilets, phone / EV charging points, garbage collection points and municipal dumps (skips, compactor trucks, landfill mounds), recycling centres, electrical substations, water towers, telecom towers, police / fire posts, petrol pumps along highways, traffic police booths, roadside chai stalls / dhabas, billboards, graveyards | 🟨 Parks, bus stands and shelters, garbage points, waste yard, substations, water towers, metro entrances, kiosks, chai stalls, telecom masts, billboards, graveyards done |
| **B9d** | Industrial: warehouses / logistics, factories (smokestacks, tanks, silos, pipe racks, conveyors, gantry cranes) with animated smoke, fans, cranes and conveyors | ✅ Done |
| **B10** | City integration (after roads and blocks exist): lots feed `BuildingSpec`s into the same generators | ⬜ |

Types are built **one at a time**, each reviewed in the Lab before moving on.

---

## Done: Suburban house grammar

File: `src/buildings/types/house.ts` (data), `src/buildings/mesher/houseMesher.ts` (geometry).

```
Lot      -> Setbacks + House + Driveway + Paths + Yard
House    -> Main mass [+ Wing (L-shape)] [+ Garage] [+ Upper volume (modern)]
Mass     -> Floors x Walls -> Bays -> Window | Door | GarageDoor
Mass     -> Roof (gable | hip | shed | flat) [+ attic window] [+ chimney]
Entrance -> Porch (posts + shed roof) | Canopy (modern)
Yard     -> Lawn + Fence/Hedge + Trees + Shrubs [+ Pool]
```

- **Styles:**
  - **Traditional:** 1–2 floors, steep gable/hip, shutters, porch, chimney.
  - **Ranch:** 1 floor, long and low, shallow roof.
  - **Modern:** flat/shed roofs, large windows, contrasting cantilevered upper volume, canopy.
- **Openings:** bays per wall and floor. Windows hidden by other volumes are skipped. The most central ground-floor front bay becomes the door. Gable attic windows, garage roll-up doors.
- **Yard:** driveway with apron to the street, front path (sometimes turning to the driveway), fence/hedge around the backyard, trees placed without overlaps, foundation shrubs, optional pool, street tree.
- **Lab:** 20 houses (adjustable) on a street, numbered labels, hover tooltip, click to focus.
- **Checked:** 500 houses generated headless with no broken geometry, every house has a door, about 2.8k triangles per house.


## Done: Row houses / townhouses

File: `src/buildings/types/rowhouse.ts`.

```
Lot   -> Row of N units sharing party walls
Unit  -> Mass [+ Bay window] [+ Recessed top floor] [+ Garage door]
Front -> Bays x Floors -> Window | Door (doors mirrored in pairs)
Entry -> Stoop + railings | Door hood + steps | Canopy
Yard  -> Paved areaway + iron fence | front garden | driveway; narrow fenced back yards
```

- **Brownstone:** 3–5 floors, varying heights, raised parlour floor with a stoop and iron railings, cornices, garden-level windows, iron front fence.
- **Terrace:** pastel units, continuous slate gable or a front gable per unit, chimney stacks on party walls, door hoods.
- **Modern townhouse:** mixed cladding, flat roofs, optional recessed top floor with roof terrace, optional integrated garages.

## Done: Small-details system (shared by all residential types)

File: `src/buildings/details/details.ts` (placement), `src/buildings/mesher/propMesher.ts` (geometry).

- **Yard:** swing set, slide, trampoline, dog house, patio set with umbrella, BBQ, garden bed, clothesline, bench.
- **Services:** water tanks (on flat roofs on a short stand, or on a tall steel stand in the yard), wall-mounted split ACs, ground AC units, solar panels, satellite dishes.
- **Street side:** parked cars, mailboxes, bins.
- **Lights:** door sconces, porch ceiling lights, garage lights, back-door lights, path bollards, lamp posts, street lamps.
- **Night mode:** lamps and some windows glow, with bloom.
- **Lab sliders:** water tank frequency, yard prop density, parked car chance.

## Done: Mid-rise mixed-use

File: `src/buildings/types/midrise.ts`.

```
Lot      -> Building at the sidewalk + paved service yard behind
Building -> Ground floor (retail) + Upper block [+ recessed top floor] + Roof room
Ground   -> Lobby door + Shops (shopfront | roller shutter) + Signs [+ awnings]
Upper    -> Floors x Bays -> Window | Balcony door + Balcony (+ sunshades, split ACs)
Roof     -> Parapet + stair room + water tanks / water tower / AC units / solar / clotheslines
```

- **South Asian plaza:** upper floors projecting over the shops, slab bands, chajjas, iron or solid balconies, roller shutters, big glowing signboards, many tanks (also on the stair room), split ACs on every side, rooftop clotheslines.
- **Main street:** brick, cornice, string courses, Georgian windows, shopfront fascia signs, striped awnings, wooden rooftop water tower.
- **Modern:** ribbon windows or full curtain wall, glass balconies, recessed top floor, rooftop AC units and solar.

## Done: Rendering optimisation (applies to every building type)

Files: `src/render/windowMaterial.ts`, `src/render/materials.ts`, `src/render/chunks.ts`, `src/buildings/mesher/lotMesher.ts`.

- **Facade shader:** every window, door, garage door, shopfront, roller shutter, sign and glass railing is one quad. Frames, mullions, glass reflections, curtains and night glow are painted in the shader.
- **Cut-out quads:** picket fences and iron railings are single see-through quads; their shadows keep the gaps.
- **6 materials, merged per chunk:** solid, window, cutout, glass, water, lamp. Lots are merged into 64 m chunks, about 6 draw calls per chunk.
- **2 LODs per chunk:** the far level drops props, frames, railings and fixtures but keeps silhouettes, facades, trees, water tanks and glowing lamp heads.
- **Hidden faces skipped:** box faces against walls, the ground or roofs are never emitted.
- **Cheap picking:** per-lot bounding boxes, no triangle raycasts.
- **Static shadows, on-demand rendering, quality presets.**

| Lot type | Before | LOD 0 (near) | LOD 1 (far) |
|---|---|---|---|
| Suburban house | ~4,600 tris | ~2,000 | ~550 |
| Row houses (6–7 units) | ~17,500 | ~7,000 | ~1,900 |
| Mid-rise | — | ~3,200 | ~1,400 |

A 60-lot street (~1 km): 122 draw calls, ~105k triangles drawn, generated and meshed in ~0.3 s.

**Budget left for the pseudo-simulation:** pedestrians and cars should be `InstancedMesh` (one draw call per model type), moved on the CPU along sidewalk / lane paths, with only nearby instances animated.

## Done: Office tower

File: `src/buildings/types/tower.ts` (generator), `polyMassMesh` in `src/buildings/mesher/lotMesher.ts` (geometry).

```
Lot     -> Plaza (trees, benches, fountain, bollards) + [Podium] + Tower + service yard
Tower   -> Footprint (rect | chamfered | rounded | round) x Modifier (none | setbacks | taper | twist)
Segment -> extruded convex polygon; facade = one shader quad per edge per floor
Crown   -> plant room + AC units | helipad | spire   [+ lit crown band]
```

- **Towers are `PolyMass`es:** convex extruded polygons, so they can be rotated (twist), scaled (taper) and stepped (setbacks). This is the massing core the supertall and apartment towers will reuse.
- **Facades:** glass curtain wall (the frame colour tints the glass) or stone grid with punched windows (new `grid` shader style).
- **Night:** offices light up floor by floor, with cool fluorescent light that varies pane by pane.
- **Designs** (`design` in the Lab, `?design=` in the URL):
  - **classic:** straight, setbacks, taper or a gentle twist
  - **spiral:** 120–220° twist, slimming as it rises
  - **flame:** swells above the base and narrows to a point, gentle twist, spire
  - **stacked:** blocks of 4–8 floors shifted and turned like a pile of boxes
  - **rotating:** every floor plate turned to its own angle around a round core, with a gap under each plate (inspired by the Dynamic Tower concept)
  - **yTower:** three wings around a hexagonal core, stepping back in a spiral, core rising into a tall spire
- **Footprints:** rect, chamfer, rounded, round, oval, triangle, hexagon, octagon, diamond. Y-towers are composites of convex wings.
- **How designs work:** each is a function "floor index -> convex polygons". Runs of identical floors merge into one volume, and the finished tower is shrunk about its axis if any floor would leave the lot.
- **Rooftop equipment** (placed inside the roof outline, clear of the plant room / helipad / spire and of each other): AC condensers or cooling towers, lattice telecom masts with sector antennas and microwave dishes, antenna clusters, large satellite dishes, window-cleaning cranes (BMU) reaching over the edge, flagpoles, lit rooftop signs, and red aviation obstruction lights on the corners of every tower over 60 m. South Asian mid-rises sometimes carry a telecom mast, and main-street blocks an antenna cluster.
- **Cost** (near / far): classic ~2,600 / ~1,100, stacked ~2,400 / ~900, Y-tower ~3,600 / ~1,700, spiral ~3,800 / ~2,200, flame ~4,400 / ~2,400, rotating ~5,800 / ~3,400. Heights range 57–301 m.

## Done: Apartment blocks

File: `src/buildings/types/apartment.ts`.

```
Lot       -> Form + site (lawns, paths, parking, playground, trees, lamps)
Form      -> slab | point tower | L-block | courtyard (perimeter block, optional gateway arch)
Facade    -> Floors x Bays -> Window | Entrance door (+ canopy) | Balcony door + Balcony
Balconies -> pattern (stacked columns | checkerboard | ends | all) x kind (loggia | glass | iron | French)
Life      -> split ACs, satellite dishes, laundry on balconies, rooftop tanks / antennas / solar
```

- **Panel:** prefab blocks, loggias painted in mixed pastels per column, floor-joint bands, many wall ACs and dishes, rooftop antennas.
- **Modern:** large windows, staggered glass balconies, rooftop AC units and solar.
- **South Asian:** painted plaster, sunshades over every window, iron balconies with laundry, split ACs everywhere, lots of rooftop water tanks, occasional telecom mast.
- **Brick:** French balconies, white windows, iron front railings, pitched roofs on half of them (wings overlap so the ridges meet cleanly).
- **Courtyard blocks** fill the lot around a private garden with a playground; half get a gateway arch through the front wing.
- **Services on the walls:**
  - **Pipes:** drainpipes / plumbing stacks from ground to roof with brackets, a shoe and a gooseneck. South Asian blocks get several stacks with a branch into the wall at every floor; panel and brick get corner downpipes.
  - **Fire escapes:** steel platforms per floor, zig-zag flights, cut-out railings and a drop ladder, on end walls of brick / panel / South Asian blocks. Some main-street mid-rises get a New York style one across two front bays.
  - **Lift shafts** (glazed, floor by floor) and **stair towers** (slit windows at the half-landings) attached to the outside, rising one floor above the roof.
  - Placement never collides: shafts are masses, so windows behind them are never placed and balconies avoid them; pipes and fire escapes are blockers that ACs and dishes stay out of.
- **Cost:** ~9,500 triangles near / ~4,400 far for a whole block (dozens of flats).

## Done: Retail

File: `src/buildings/types/retail.ts`.

- **Strip mall:** single-storey row of shops behind a covered walkway (`arcade` porch), marked parking with lot lights, pylon sign, loading doors and dumpsters on a service lane, rooftop AC units.
- **Big-box store:** large box with a brand stripe, a taller glazed entrance block with the main sign, a second giant sign, loading docks with trucks backed in, rooftop units and skylights, a huge lot with trolley shelters.
- **Petrol station:** fuel canopy (lit underneath, brand band glows at night) over pump islands with squeegee buckets, convenience store, price pylon, cars at the pumps. Extras: a drive-through car wash bay (lit sign, spinning brushes, sometimes a car inside), tyre air / water post, vacuum stations, EV chargers, puncture-repair tyre stacks, and an ice chest / gas-cylinder cage / vending machine along the shop front.
- **Bazaar:** South Asian market row of narrow 2–3 storey shops in different colours, half-open roller shutters, stacked lit signboards, striped awnings, fruit stalls on the pavement; sunshades, iron balconies, ACs and tanks above.
- **Car showroom:** tall glazed showroom with a brand cornice, service bays behind, a display forecourt with rows of angled cars, a hero car on a lit platform, pennant strings along the street and a pylon sign.
- **Shop types** (`src/buildings/details/shops.ts`): every shopfront in strip malls, bazaars and mid-rise ground floors is a specific shop with its own signs, awning habits and frontage. Western and South Asian streets use different mixes.
  - café / restaurant: tables and chairs, umbrellas when not under a roof, menu boards, planters, festoon string lights
  - grocery: tiered produce crates (and a fruit stall on deep South Asian pavements); florist: flower stands
  - pharmacy: glowing green cross; barber: barber pole; bank: ATM in the wall
  - bakery: menu board and bench; clothing: clothes rails (South Asia); hardware: goods stacked outside
  - mobile shop: bright signs; tea stall: plastic tables and chairs; motorbike shop: motorbikes lined up
  - South Asian streets also get parked motorbikes in front of other shops
- **Reusable new pieces:** `ParkingLot` (asphalt + stall lines, cars parked nose-in), arcade porch, pylon signs, fuel canopy / pumps, trolley shelters, dumpsters, trucks, market stalls, parking-lot light poles.
- **Cost** (near / far): strip mall ~7,600 / ~500 (mostly parked cars), big box ~2,600 / ~1,200, petrol station ~1,800 / ~400, bazaar ~5,400 / ~2,900.

## Done: Industrial

File: `src/buildings/types/industrial.ts`; animation in `src/render/animation.ts`.

- **Warehouse:** ribbed metal cladding (new `cladding` / `claddingStrip` shader styles), flat or sawtooth roof with north lights, loading docks with a canopy and trucks, glazed office annex, container stacks (sometimes under a gantry crane), rooftop and wall exhaust fans.
- **Factory:** metal-clad or old brick sawtooth hall, boiler house, 1–3 smokestacks with aviation lights, tank farm in a bund with a pipe rack, silos fed by conveyors, rooftop cooling towers, crane yard, sometimes a wind turbine.
- **Both:** security fence with gate and gatehouse, floodlights, forklifts, pallets, drums.
- **GPU animation layer:** smoke and steam particles (billboards, wind drift, darker at night), spinning fans / turbine rotors / car-wash brushes, sliding gantry cranes and conveyor crates. All motion is computed in the vertex shader from one time uniform; one draw call per kind for the whole city. View → animations toggles it; animation-only frames are capped at 30 fps.
- **Cost** (near / far): warehouse ~5,200 / ~2,600, factory ~5,000 / ~2,100, plus the animated layer.

## Done: Civic

Files: `src/buildings/types/civic/` (`site.ts` toolkit, `grounds.ts` landscape toolkit, `health.ts`, `education.ts`, `public.ts`, `parks.ts`, `landscape.ts`); sports surfaces in `src/buildings/mesher/courtMesher.ts`; walks, lakes and plazas in `src/buildings/mesher/groundMesher.ts`.

- **Linked paths** (`Site.linkPaths`): every door and extra target (courts, stands) is joined to the nearest path, drive, car park or the street by the shortest clear route: L-shaped, or round buildings via their edges. Used by the hospital, schools and university, so the buildings read as one campus.
- **Shared site toolkit:** one `Site` per lot collects masses, windows, doors (which clear the windows they overlap), signs, parking, courts, fences with gates, flags, path furniture and trees, and emits a `HouseModel`. Each form has a recommended lot size (`CIVIC_LOTS`) and a frequency weight.
- **Health:**
  - hospital: tall ward block with a big red cross and rooftop helipad, glazed lobby with a drop-off canopy and loop, side and back wings, emergency department (canopy, red sign, ambulances, own drive), parking, flags
  - clinic: 1–2 storeys, glass entrance under a canopy, lit green cross, a few stalls, sometimes an ambulance
- **Education:**
  - primary school: low L-block in bright colours, playground (climbing frame, swings, seesaw, slide on a soft surface), small pitch or court, school bus bay, bike rack, fence
  - high school: 3-storey U-block around a courtyard, gym hall, running track around a football field with bleachers and floodlights, basketball or tennis court, buses, staff parking
  - university campus: admin hall with a clock tower, quad with cross paths, fountain and benches, lecture halls, library with a portico, dorm slabs, courts, parking, campus bus, stadium-style sports ground
- **Public:**
  - stadium (`stadium.ts`, parametric seating bowl in `bowlMesher.ts`), eight designs:
    - classic: four roofed grandstands, corner floodlight masts, scoreboard on an end stand, sponsor banners
    - bowl: continuous rounded-rectangle bowl, 1–2 tiers with a glazed hospitality band, canopy or open
    - round: near-circular / oval bowl
    - horseshoe: open at one end with a scoreboard standing in the gap
    - oculus: huge roof over every seat with an open centre ringed by lights
    - domed: fully covered arena with panel bands and a skylight ring
    - athletics: running track round the pitch, roof over the main side only
    - cricket: oval outfield, low stands, heritage pavilion with a veranda in the open end, sight screens, six floodlight masts
    - all designs:
      - the bowl is a superellipse sized to enclose the pitch or track, then scaled to fit the lot
      - facades are plain, ribbed, glass or banded, with lit entrances
      - LED pitch walls and ad boards
      - a shared entrance plaza with ticket booths, flags and parking
    - the Lab's "stadium design" picker or `?stadium=` chooses one
  - train station: glazed concourse and wings, taxi rank, platforms with long canopies, tracks, trains, enclosed footbridge
  - bus stand: terminal hall, sheltered island platforms, buses in the bays, rickshaws and taxis
  - parking garage: 3–6 open decks with cars on every level, a two-lane scissor-ramp tower beside the decks (ramps alternate lanes and directions between landings at each end, so they never intersect), stair core, "P" signs
  - fire station: bay doors, trucks on the apron, crew quarters, drill tower
  - police station: blue sign, patrol cars with light bars, fenced yard
- **Parks and services:**
  - park (`landscape.ts`), laid out probabilistically:
    - a style (formal, natural or sporty) sets path curvature, lake odds, tree density and the feature mix
    - gates on the street side, sometimes on the sides and back; often a blobby lake
    - 3–9 features placed by rejection sampling: fountain plaza (animated water spray), playground, gazebo with picnic tables, basketball or tennis court, statue, flower garden, toilets and kiosk, small pond; plus junctions with a shade tree
    - walks join everything on a visibility graph (waypoints round obstacles and the lake). Each feature links by its shortest route, plus a few loops. Single hops bow gently, and multi-hop routes are smoothed
    - walks over the lake become arched footbridges
    - lamps and benches face the walks; formal parks get tree avenues; elsewhere trees grow in Gaussian clumps
  - zoo (`landscape.ts`):
    - street forecourt with a ticket office, gift shop, entrance arch, flags, car park and bus
    - inside a fenced ground: a hub fountain and a flamingo lake with a bridge
    - enclosures: savanna (giraffes, zebras, antelope), elephants, big cats, bears, hippos (sitting in the pool), rhinos, penguins and antelope. Each has its own ground, fence height, pool, rocks, trees and sometimes a keeper house, plus a viewing point facing the hub
    - reptile house, cafe with tables, toilets and an aviary dome, all on the same curving walk network
    - 10 low-poly animal species (`animal` prop)
  - waste yard: landfill mounds with a bulldozer, transfer shed, weighbridge and gatehouse, skips, recycling dumpsters, garbage trucks
  - collection point: walled pad with dumpsters and bag piles
  - utility: substation (transformers, control house, pylons) and / or a water tower with a pump house
- **Sports surfaces:** football, cricket, basketball, tennis, running track, playground; line markings only up close.
- **Far LOD:** big structures (stands, floodlights, decks, canopies, towers) stay; rails, pylons and transformers get cheap stand-ins.
- **Cost** (near / far):

  | Form | Near | Far |
  |---|---|---|
  | clinic | ~2,100 | ~540 |
  | primary school | ~4,600 | ~850 |
  | fire station | ~3,300 | ~630 |
  | police station | ~4,900 | ~820 |
  | park | ~9,200 | ~3,100 |
  | zoo | ~36,000 | ~8,000 |
  | hospital | ~16,000 | ~3,600 |
  | high school | ~15,800 | ~2,800 |
  | stadium | ~18,000–34,000 | ~3,500–4,500 |
  | train station | ~17,000 | ~3,700 |
  | parking garage | ~17,000 | ~4,700 |
  | university | ~49,000 | ~11,000 |

## Done: Places of worship

File: `src/buildings/types/worship.ts`; architectural pieces in `src/buildings/mesher/sacredMesher.ts` (surfaces of revolution).

- **New facade styles:** round arch, pointed arch, rose window and stained glass. Spandrels take the wall colour, and stained glass glows in colour at night.
- **Pieces:**
  - domes: hemisphere, onion, Mughal bulb, fluted gold lotus, lead dome on a windowed drum with a lantern, saucer
  - minarets: Mughal octagonal with balconies and a chhatri, Ottoman pencil, modern needle, neighbourhood with loudspeakers
  - chhatris; church spires (Gothic with pinnacles, pyramid, belfry cupola, onion)
  - nagara shikhara with clustered towers, amalaka and kalash; Dravidian vimana; painted gopuram
  - pagoda, stupa with prayer flags, Nishan Sahib, tent roof
  - buttresses, gravestones, stone lanterns; finials (crescent, cross, Orthodox cross, kalash)
- **Mosque:**
  - Mughal: red-sandstone compound, arcaded cloisters, ablution pool, gateway, pishtaq, three marble domes, four minarets
  - Ottoman: cascading lead domes, domed portico, şadırvan, pencil minarets, small graveyard
  - modern: folded tent hall with needle minarets and reflecting pools, or a cube with a saucer dome
  - neighbourhood: small dome, loudspeaker minaret, water tank, wall
- **Church:**
  - Gothic: nave with aisles and transept, buttresses, stained glass, rose windows; a west spire or twin towers; churchyard
  - colonial: round arches, pyramid or belfry tower
  - modern: A-frame with a free-standing bell tower
  - Orthodox: cross plan with onion domes
- **Hindu temple:**
  - nagara: platform, porch, pyramid-roofed hall, shikhara, saffron flag, corner shrine, flower stalls
  - Dravidian: walled compound, gopuram, vimana, hall, temple tank with a pavilion, flag mast, palms
- **Gurdwara:** white Darbar Sahib with a gold lotus dome and corner chhatris, either in the middle of the sarovar on a causeway or beside it; Nishan Sahib, langar hall, gateway.
- **Buddhist:**
  - pagoda temple: gate, hall, 3–7 tier pagoda, cherry blossom, lanterns, pond and bridge
  - stupa: terraces, prayer flags, ring of chortens, monastery
- **Far LOD:** the pieces switch to fewer segments and drop small details; tiny pieces are skipped.
- **Mosque life:**
  - rows of prayer carpets facing the qibla in the courtyards (Mughal, Ottoman), on the forecourt (modern, neighbourhood)
  - wudu taps along the pool / round the şadırvan, and shoe racks
  - the gurdwara has carpet runners along the parikrama round the sarovar
- **Cost** (near / far): ~0.6k–11k / ~0.4k–6.4k triangles. The Mughal mosque is the heaviest.
- **Lab:** the "places of worship" type with a style picker (or `?worship=` a faith or a style). The neighbourhood mosque, colonial and modern churches and the nagara temple also appear on mixed streets.

## Done: Hotels

File: `src/buildings/types/hotel.ts`.

- **Business:** glazed podium with a porte-cochère over a drop-off loop and taxis, guest tower (14–28 floors) with a lit name sign and sometimes a glass sky bar, flags.
- **Resort:** lobby with a porte-cochère, long slab with a balcony to every room facing a lagoon pool deck (loungers, parasols, pool bar, palms), tennis court.
- **Motel:** two storeys of rooms (door + window each) facing the car park, upper walkway with railings and end stairs, office with a red VACANCY sign, tall roadside sign, fenced pool, ice and vending machines.
- **Landmark designs** (inspired by famous hotel shapes, not copies):
  - sail: a sail-shaped tower tapering to a point, white ribbed facade, exoskeleton legs and braces, cantilevered helipad, spire; reached by a causeway between lagoons with fountain jets
  - sky park: three towers on a podium joined by a sky deck that cantilevers past the last one, with an infinity pool, loungers, parasols and a planted edge
  - arch twin: coral towers with stepped, domed crowns, a bridge suite high between them over a giant gold arch, fountain plaza
  - pyramid: a dark glass pyramid (curtain-wall bands on the sloped faces) with an obelisk and a palm drive
  - cylinders: one to three round glass towers, the tallest with a revolving-restaurant crown and antenna
  - terraced: a ziggurat resort stepping back on both sides, with planted terrace edges and a lagoon deck
- **New props / trees:** lounger, parasol, palm tree, strut, arch rib, obelisk, hedge row, glass pyramid; civic sites can now use polygon (round / tapering) towers.
- **Lab:** the "hotels" type with a style picker (or `?hotel=`); business hotels and motels also appear on mixed streets.

## Done: Vehicles and flying traffic

Files: `src/buildings/mesher/vehicleMesher.ts` (car types), `src/render/helicopters.ts` (fleet). Every parked car used to be the same model. Now there's variety on the ground and a little life in the air.

- **Vehicle types:**
  - sedan, hatchback, SUV, jeep (boxy, spare wheel on the back), pickup (open bed), EV (smooth nose with a light bar and a glass roof), minicar, van / minivan, sports coupe
  - auto-rickshaw, used explicitly by rickshaw stands
  - every car picks a type from its position (weighted towards sedans, hatchbacks and SUVs), so existing car parks, streets and garages vary without changing the generators
  - police cars keep their light bar
  - each type has its own far-view stand-in (~24 triangles)
- **Flying helicopters:**
  - 2–3 helicopters with body, tail boom, tail rotor, skids and a spinning main rotor
  - they fly between the scene's helipads (hospital roofs, tower crowns, the sail hotel) as a state machine: idle on the pad with the rotor spinning up → vertical lift-off → turn towards a random other pad → climb above the skyline → cruise with a nose-down pitch → descend → land → idle
  - with a single helipad they fly loops round the city and come back; with no helipad there are none
  - a few instances updated on the CPU each frame, inside the existing animation layer (30 fps cap, View → animations toggle)
  - View → "🚁 follow helicopter" (or `?follow=1`) gives a chase camera behind one of them
  - tested over 15 simulated minutes per scene: every landing is exactly on a pad, cruising always happens above the skyline, and all pads get visited
- **Later, with the road network:** moving cars, buses and rickshaws on the roads; pedestrians.

## Done: Vehicle details, water towers, power stations and farms

Files: `src/buildings/mesher/vehicleMesher.ts` (doors), `src/buildings/mesher/utilityMesher.ts` (water towers, power and farm kit), `src/buildings/types/power.ts`, `src/buildings/types/farm.ts`; crop fields in `courtMesher.ts`. Lab: "power stations" and "farms" building types with style pickers (`?power=`, `?farm=`).

- **Vehicle details:**
  - door seams and handles on every car type: 4-door, 2-door, the van's sliding door, the pickup cab
  - cab doors and handles on trucks, garbage trucks, fire trucks (plus locker shutters), ambulances (plus rear doors) and buses (folding glass doors)
  - drawn only up close, so they cost nothing far away
- **Water towers (variants of one prop):**
  - pedestal: column and drum (the existing one)
  - classic legged: four to six braced steel legs, a drum with a conical roof, a ladder and a walkway
  - spheroid: a "golf ball" sphere on a slender stem
  - concrete overhead reservoir: a South Asian concrete drum on columns with ring beams
  - fluted chalice: a concrete stem flaring into a wide bowl
  - lattice hyperboloid: a criss-cross steel lattice tower with a tank on top
  - used by utility sites, farms and waterworks
- **Power stations (new "power" building type):**
  - nuclear: hyperboloid cooling towers with big animated steam plumes, reactor containment domes, turbine hall, switchyard with transformers and pylons, security fence
  - coal: boiler house, tall chimneys with smoke, coal stockpiles fed by conveyors, a rail siding with coal wagons, smaller cooling towers, switchyard
  - gas (combined cycle): turbine halls, heat-recovery boilers with slender stacks, fan cooling banks, fuel tanks
  - solar farm: rows of tilted panel tables, inverter cabins, substation
  - wind farm: wind turbines with spinning rotors, control building, substation
- **Farms (new "farms" building type):**
  - fields of striped crop rows: wheat, maize, ploughed furrows, rice paddies, sugarcane
  - crop farm: farmhouse, red barn, silos, tractor, combine harvester, round and square hay bales, centre-pivot irrigation, windpump
  - dairy: cow sheds, cows, feed silos, milking parlour, hay barn, paddocks
  - orchard: rows of fruit trees, packing shed
  - greenhouse farm: rows of glass greenhouses and a packing shed
  - South Asian village farm (dera): mud-brick courtyard house, buffaloes, charpai beds, tubewell with a small pool, conical haystacks, tractor-trolley, wheat / sugarcane / rice fields
  - new animals: cow, buffalo, sheep, goat, chicken
- **Testing and cost:**
  - every power station and farm type passed the headless test (no clashes, animals or vehicles inside buildings, or props off the lot), and each was checked in a screenshot
  - cooling-tower steam uses longer-lived, faster-rising particles so the plumes billow tens of metres
  - cost: nuclear and coal ~32–36k near / ~4k far, gas ~20k / ~3.6k, solar ~23k / ~0.8k, wind ~5k / ~1k; farms ~7–23k near / ~1–9k far (the orchard's trees are the heaviest)
- **Fix found along the way:** the dark coping on flat parapet roofs was drawn as one lid over the whole roof, so every flat roof showed up grey up close. It now caps only the parapet ring, and roofs show their real colour.

## Terrain generation (done)

The first city-layer phase: the land the city will sit on. It is its own page, the Terrain Lab (`terrain.html`), with `src/terrain/` as the module the city layer will later read.

- **Map:** a seeded 4 × 4 km heightmap (513² samples, ~8 m cells), sea level at y = 0.
- **Coastline:** the sea sits on one side, chosen at random. The shore is shaped by warped fractal noise into bays, headlands and a continental shelf, with a gently sloping coastal plain where the city will go.
- **Islands:** 2–5 offshore islands of different sizes, some hilly, each ringed by beach.
- **Mountains:** a range far inland built from ridged multifractal noise (sharp crests, valleys between), with rocky slopes and snow caps above a ragged snowline.
- **Hills and plains:** low rolling fBm in between, fading out towards the coastal plain.
- **Lakes:** 3–5 inland lakes carved as irregular bowls. Each lake's level sits just below its rim so the water is contained, and the lakes have their own shores.
- **Rivers:** 1–2 rivers traced downhill from the mountains (on a depression-filled copy of the map, so they never get stuck) to a lake or the sea. They carve a channel that keeps descending and widens as it goes; the water is drawn as a ribbon.
- **Surface colour (biomes) by height, slope and moisture:**
  - beach sand at the waterline, wet sand just under it, and the seabed darkening with depth (seen through the water)
  - grassland in several tones, darker forest areas, dry scrub
  - rock on steep slopes, snow on the peaks
- **Forests:** instanced trees in clusters wherever the forest mask allows (one draw call per tree type).
- **Rendering for weak GPUs:** terrain in chunks with two detail levels and skirts to hide cracks, flat-shaded low-poly style. The sea is one large plane out to the horizon; lakes and rivers are their own water meshes.
- **Terrain Lab UI:**
  - seed, plus sliders for mountains, islands, lakes, rivers and coast shape
  - a 2D minimap of the generated map
  - orbit / pan / WASD navigation, fly-to on double-click
  - stats (triangles, generation time)
- **For the city layer:** queries for height, slope, water and "buildable" (dry, flat, not forest), so roads and blocks can be laid on it next.

**What was built** (`src/terrain/`: `noise.ts`, `generate.ts`, `mesh.ts`, `main.ts`; page `terrain.html`):

- **Noise:** seeded simplex, plus fBm, ridged multifractal and domain warping.
- **Base field:**
  - A coast field (distance along a random sea direction, warped) gives the shore, a shallow shelf and the deep sea.
  - A gently rising coastal plain with rolling fBm hills sits behind it.
  - A mountain belt further inland uses warped ridged noise inside a slow "massif" envelope.
- **Thermal erosion** (45 passes, talus slope 1.05) turns needle peaks into mountains with scree slopes.
- **Islands:** offshore discs with a warped outline and a hilly profile, kept clear of the map edge.
- **Lakes:**
  - Placed on inland sites with a modest rim, never below sea level (no flooded lagoons).
  - The water level sits just under the rim.
  - The bowl is carved, then a shore rises gently, then an embankment tapers away at a gentle grade (no cliffs on the downhill side).
  - The shoreline polygon follows the warped bowl.
- **Rivers:**
  - Steepest descent on a priority-flood-filled copy of the map, so they never get stuck.
  - They start on high mountain cells and end in the sea, at the map edge or in a lake. A river that reaches a lake's shore flows in and its surface meets the lake flush.
  - Paths are Chaikin-smoothed, and the bed only ever descends. They widen (10 → 44 m) and deepen downstream.
- **Water mask:** per sample, one of dry, sea, lake or river. `waterAt`, `heightAt` (bilinear), `slopeAt` and `buildable` are exported for the city layer.
- **Moisture:** noise, plus water proximity (coast, lakes, rivers). It drives the grass tones, forests and tree density.
- **Trees:** about 7–11k instances in three kinds (broadleaf, conifer at altitude, palm on beaches), one draw call per kind with per-instance tints.
- **Colours:**
  - seabed by depth, wet sand, beach sand on low gentle ground
  - dry / green / lush grass, forest floor, alpine meadow
  - rock by slope and height, snow above a snowline set to 68 % of each map's highest peak
- **Mesh:**
  - 8 × 8 chunks with three detail levels (8 / 32 / 64 m cells), picked by camera distance.
  - Flat-shaded vertex colours.
  - Coarse levels sink their vertices into lakes and rivers so narrow water stays visible.
  - Skirts hide the cracks; they have their own polygon-offset material so their top edges never z-fight.
- **Horizon:**
  - The same base field continues 3 map-widths out as a coarse ring (256 m cells), with the map cut out.
  - Skirts on both sides of the seam, and the map's outer ~200 m is blended into the ring's coarse grid so they meet exactly.
  - The far edge fades into the fog.
- **Water rendering:** a subdivided sea plane plus lake shapes and river ribbons, all Lambert. Specular gave a blown-out Fresnel wash at grazing angles.
- **Terrain Lab:**
  - seed / new seed
  - sliders: mountains, land share, coast roughness, islands, lakes, rivers
  - toggles: water, trees, wireframe; detail distance; sun direction
  - minimap (click to jump), double-click to fly, WASD
  - URL params: `seed`, `cam`, `water=0`, `trees=0`
  - opens from the sea side, looking inland
- **Build:** `vite.config.ts` builds both pages.

**Costs (4 × 4 km map, 513² samples):**

- Generation takes ~1.2–1.6 s and meshing ~0.6 s; both are one-off on a new seed.
- The overview draws ~250–350k triangles; trees are most of it.
- Tested headlessly on 8 seeds and at every slider extreme:
  - 4/4 islands and 4 lakes everywhere
  - 0 leaking lake shores
  - 0 uphill river steps
  - no NaNs

## Terrain v2: a planned region (done)

The user's change: far fewer mountains, a smaller map, and the map laid out around what goes on it.

- **Map:** 3 × 3 km at the same 513² samples, so the cells are 6 m instead of 8 m.
- **Layout (seeded):**
  - **Main city:** a waterfront city on the coast, about 1 km across, with a seeded name (-abad / -pur / -kot / -garh / -nagar).
  - **Two towns:** about 400 m across, 300–1,150 m from the city and apart from each other.
  - **Farmland:** next to one of the towns.
  - **Island district:** offshore in front of the city, with a flat plateau for buildings and a beach ring.
- **Flat building land:** the city and towns are smoothed into gently sloping land (the coastal ramp, ~3 %, with the hills removed). Farmland keeps a quarter of its roll.
- **Highways:** main city → each town.
  - Routed as a gentle curve that keeps off the sea and the mountain.
  - The height profile is a moving average of the ground, max grade ~4–8 %.
  - The ground is cut and filled to the road, blending back over the verges.
  - Drawn as asphalt with edge lines and a dashed yellow centre line.
- **Bridge:** a road-and-rail bridge from the city to the island.
  - It crosses the water at ~7–9 m clearance, with its ends graded into the land.
  - Deck: a road on one side and a ballasted rail track (rails and sleepers) on the other, with parapets.
  - Piers every 36 m, plus a tied arch with hangers and wind braces over the main span (red or white).
- **One mountain**, placed as far from everything as possible and wholly inside the map. If it doesn't fit, it shrinks, and with the mountain slider at 0 there is none.
  - Shape: a warped cone with ridged spurs plus fine rock noise.
  - **Hydraulic erosion** (droplets, ~1 per cell over the mountain) carves gullies and lays fans at the foot; a light thermal pass follows.
  - Shading by curvature: darker, greener gullies and paler ridges. Snow uses the relative snowline, conifers grow up its flanks.
- **Rivers removed** (code, mesh and UI).
- **Lakes and small islands:** placed clear of the sites, roads, bridge line and mountain core.
- **Farm fields:** drawn as crisp draped quads (a staggered field grid with furrow stripes and hedgerow gaps), not painted into the 6 m terrain grid.
  - Hedgerow trees sit along the field edges.
  - No trees in the towns, on the island plateau or within 17 m of a road.
- **Zones:** a per-sample zone mask (city / town / farm / island / road) plus `zoneAt`, `fieldAt`, `sites` and `links` for the city layer.
- **Terrain Lab:**
  - floating site labels (with names; the mountain shows its summit height)
  - site outlines and links on the minimap
  - sliders: mountain (0 = none), land share, coast roughness, small islands, lakes
  - the overview frames the whole region from the sea
- **Costs:** generation ~0.5–0.8 s (it was 1.5 s), about 5–7k trees.
- **Tests:** headless on 10 seeds plus every extreme:
  - always 2 towns, a farm, the bridge and 2 highways
  - no highway point on water
  - the city, towns and island average 4 % slope
  - the bridge ends sit on the ground

## City generator (first version done)

**Status:**
- Works end to end:
  - code in `src/city/` (layout, lots, streetMesh, cityChunks, main), plus `city.html`, `massingMesher.ts` and window-shader styles 22 / 23
  - about 290–320 lots per region; the plan takes ~0.2–0.3 s and the street meshes ~0.4 s; buildings stream in after that
  - big buildings share their superblock with ordinary lots in the strips beside and behind them, so there's no empty paving
  - downtown is mostly towers
  - checked in day, night and close-up screenshots
- **Next:**
  - moving traffic and pedestrians
  - a waterfront promenade along the coast
  - the rail line continuing off the bridge
  - street-light pools at night
  - real-GPU frame-rate tuning (detail distances, chunk size)


Fill the terrain's sites with streets and every building type from the Building Lab, sized and zoned to fit, on a new page: the **City** view (`city.html`, code in `src/city/`).

- **Street layout:** each site gets its own street grid, turned to face the coast.
  - Block sizes depend on the district: small downtown blocks, larger ones further out.
  - Every few streets is an arterial (wider, 4 lanes, with a tree-lined median).
  - Blocks are clipped to the site outline and to dry land.
  - Big uses (stadium, university, zoo, hospital, high school, big park, landmark hotels and mosques, train station) merge 2 × 1 or 2 × 2 blocks into a superblock, and the streets inside it are removed.
- **Lots:** blocks are split into two back-to-back rows of lots facing their streets, with widths drawn from each type's size range. Big uses take a whole block or superblock, facing its best street. Leftover land becomes gardens, courtyards or parking.
- **Main city districts** (by distance from a downtown on the waterfront, plus noise):
  - **Downtown:** office towers in all designs, landmark hotels (sail, sky-park, twin arch, pyramid, cylinders, terraced), apartment towers and parking garages.
  - **Inner ring:** mid-rise blocks, apartments, retail and bazaars, civic buildings (hospital, police, fire, clinics) and places of worship.
  - **Residential rings:** row houses, houses and some apartments, with primary and high schools, parks, local mosques, churches and temples, clinics and corner shops.
  - **Industrial / port sector:** warehouses and factories, a waste yard, utilities and a collection point.
  - **Specials:** one stadium, one university campus, a central park and maybe a zoo, a bus stand, and a train station at the bridge landing.
  - **Outskirts:** the power station (coal, gas, nuclear, solar or wind) sits outside the city on the industrial side.
- **Towns:** houses and row houses, a bazaar or strip mall, a local mosque, a primary school, a clinic, a small park and a gas station by the highway.
- **Island district:** resort and landmark hotels, a few towers, a park and a plaza, reached from the bridge.
- **Farmland:** farmsteads (crop, dairy, orchard, greenhouse, village) around the edge of the fields.
- **Terrain integration:**
  - Each site's relief is compressed (to under 1 % grade) and blended back into the land around it.
  - Blocks are flat pads with curbs, and low retaining walls where the street falls away.
  - Streets follow the graded ground.
  - Highways are trimmed to the city edge and joined to the grid; the bridge landing joins the waterfront road.
- **Roads:** asphalt with lane markings, centre lines and zebra crossings at junctions; curbs, verges and sidewalks; street lamps that glow at night.
- **Rendering for weak GPUs:**
  - Chunks about 150 m across.
  - **Three LODs:** near (full detail), far (silhouette and facades), and a new **massing** level. Massing draws each building as its volumes, each wall one quad with a facade style that repeats windows floor by floor, so it still lights up at night.
  - Built progressively under a per-frame time budget; the near level is built only for chunks the camera approaches.
- **Life:** the animation layer (smoke, fans, fountains...) and helicopters between helipads. Moving traffic comes next.
- **City page:** the seed is shared with the Terrain Lab; district and landmark labels, a minimap, day / night, click a building to inspect and fly to it, and stats.

## City generator v2: organic streets, bigger region (done)

The user's feedback: "a world of boxes", too few buildings.

- **Map:** 4.6 km at 6 m cells (it was 3 km). Site sizes scale with the map: the main city is ~1.9 km across, and the towns, island, farmland and mountain are about 1.5× bigger.
- **Organic street network** (`src/city/graph.ts`): a planar graph of road polylines. Crossings are split and nearby ends snapped, dead ends are dropped, and the faces it traces become blocks of any shape.
- **Main roads:**
  - City: curving radial avenues out of downtown, five ring roads, a perimeter road at the city limits, a waterfront drive along the coast, and the bridge avenue.
  - Towns: a main street towards the city, a cross street, a ring lane and two radials.
  - Island: the bridge avenue and a ring road.
- **Side streets:** each area between main roads gets its own grid, turned to its longest main road. Block size depends on the district.
  - A new **old town** district, on the waterfront flank of downtown, has tight, deliberately irregular lanes.
  - Side streets hugging a main road are dropped, since they only cut slivers.
- **Big buildings:** they reserve frontage on a main road before side streets are drawn, and the side streets go round them. That covers the station, landmark hotels, Grand Mosque, stadium, university, hospital, central park, two high schools, the zoo, waste yard, bus terminal, six primary schools, extra parks and a cathedral or temple.
- **Lot packing:** rectangular lots are packed along every block edge. Fronts face the street; depths are fitted so lots stay inside the block and don't overlap. A second pass squeezes narrow lots into the gaps. Smaller plots: houses 12–18 m wide.
- **Leftover space:** small or thin blocks become green pocket parks with trees, blocks left mostly empty become green squares, and other leftover ground gets groves or plaza trees.
- **Flush blocks:** the relief is compressed harder (×0.22), so blocks sit flush with their streets instead of on raised trays.
- **Rendering:** the massing LOD now draws trees (an 8-triangle crown per tree, street trees included). Junctions are discs, and block curbs, verges and sidewalks follow any outline.
- **Bug fixed:** towers on shallow lots (under ~34 m deep) produced geometry kilometres away, which showed up as a grey sheet over the city. Towers now keep their full minimum depth, and any model with absurd bounds is regenerated as a mid-rise.
- **Results:** 1,560–1,900 lots per region (about 1,100–1,270 in the main city), up from ~300. Planning takes ~1.3–3 s.
- **Still to do:**
  - Generation isn't fully deterministic: the browser and Node give slightly different lot counts for the same seed.
  - A few large wedges at the downtown hub still stay paved.
  - Frame-rate tuning on the real GPU. With full facade detail out to 1,100 m, the overview drew ~1.5M triangles, so the default is now 750 m.
  - Moving traffic.

## City v3: real-world planning models and zoning (mostly done)

The user asked for cities inspired by real ones (zoning, maps), without the fixed "1 island, 1 mountain" template.

- **Region variety:**
  - 1–3 towns, farmland next to them, and a 50 % chance of an island district.
  - 0–2 mountains and a few lakes.
  - A port on the city's coast.
- **City plan types** (picked by seed, or with `?plan=`):
  - **Radial** (Paris, Washington): star avenues out of a central hub and ring boulevards.
  - **Grid** (Barcelona's Eixample, Manhattan): a regular avenue grid aligned to the coast, square blocks with cut (chamfered) corners, and one or two diagonal avenues cutting across.
  - **Sectors** (Islamabad):
    - Square sectors separated by wide avenues with green belts.
    - Each sector has a central markaz (shops, mid-rises, a mosque) and a sector park.
    - A Blue Area downtown strip along the main avenue.
  - **Old city plus expansion** (Lahore, Delhi, Karachi):
    - A walled old city of tight organic lanes ringed by a circular road and a garden.
    - Colonial civil lines next to it: big grid blocks with bungalows.
    - Modern housing schemes ("phases") beyond, each with its own grid.
- **Zoning** from classic urban geography:
  - Concentric rings (Burgess): downtown, then a mixed inner ring, then residential densities falling outward.
  - Sectors (Hoyt): industry and the port along one stretch of coast and the highway corridor, workers' housing next to it, and an upmarket area (villas on big plots) on the other side, along the water.
  - Multiple centres: sub-centres (markazes and local high streets) where main roads cross.
  - Corridors: lots fronting main roads become shops and mid-rises (commercial strips), with homes behind them.
  - Institutional land (campus, hospital) and a network of parks and green belts.
- **Port:** a container terminal on the coast, with quays built out into the water, container stacks, gantry cranes and moored cargo ships.
- **Zoning map:** a toggle on the City page shows a big 2D map in real zoning-map colours (residential yellow / orange / brown by density, commercial red, industrial purple, institutional blue, parks green) with a legend.
- **District names** matched to the plan type: Blue Area, Sector F-7, Old City, Civil Lines, DHA Phase 2, Eixample, Midtown...

**Status:**
- **Done:**
  - region variety (1–3 towns, 1–2 farms, an island in about half of regions, 0–2 mountains)
  - the four plan types, in `src/city/plans.ts`; pick one with `?plan=radial|grid|sectors|oldcity` or the "city plan" picker
  - green belts on the road graph, Barcelona chamfers, and side-street lattices aligned across avenues
  - Burgess / Hoyt / multiple-centre zoning, plus commercial corridors on main roads
  - elite villa districts, markaz cores, port districts with container-terminal yards (`src/city/port.ts`)
  - named areas
  - the zoning map (`src/city/zoningMap.ts`; M or the menu toggle, `?zoning=1`)
  - landmarks whose block fails are built standalone
  - the city may reach its waterfront past its nominal outline
- **Results:** 960–1,540 lots per region; every plan and seed generates without errors.
- **Not done yet:**
  - quays built out into the water, gantry cranes and moored ships at the port (port yards are on land for now)
  - an airport
  - the industrial share runs high on some old-city seeds (about 25 %)

## Port, airport, railway and street furniture (done)

- **Port:**
  - Concrete quays built out into the water from the port district's coast, with quay walls down to the seabed.
  - Container yards on the quays, and a service road from the waterfront drive.
  - Ship-to-shore gantry cranes along the berth, with their booms out over the water.
  - Moored cargo ships: a hull with a raked bow, rows of deck containers, a bridge with lit windows, and a funnel.
- **Airport:** on flat land outside the city, with its approaches kept clear of everything else.
  - The runway has edge lines, a dashed centreline, threshold "piano keys" and touchdown marks.
  - A parallel taxiway joins it through several links, all with yellow centrelines.
  - A concrete apron with an airliner on each stand.
  - A glass terminal, a control tower and hangars.
  - Runway edge and approach lights glow at night.
  - An access road links it to the city.
- **Railway:** one line, planned before the city's streets, so blocks form round it and streets cross it.
  - **Route:** it runs from the bridge (whose deck already carries a track) past the central station, out through the city, through each nearby town (each gets a station), then off the map to "the rest of the country".
  - **Routing:** A* over the terrain, avoiding water, steep ground and mountains.
  - **Gradients:** the height profile is smoothed to gentle railway grades, with embankments and cuttings.
  - **Track:** a ballast bed, sleepers, two rails, and catenary masts every ~50 m.
  - **Level crossings:** wherever a street crosses, with striped barrier arms and red warning lights.
  - **Trains:** a few run along the line, stopping at the stations.
- **Street furniture:**
  - Traffic lights at the junctions of main roads, on corner poles with mast arms over wide roads, glowing red / amber / green at night.
  - Fire hydrants along the sidewalks.
  - Pad-mounted electricity transformers.
  - Utility poles with pole-top transformers and overhead wires along residential and town streets.
  - Bus stops (shelter and bench) on the arterials.
  - All of it is hidden beyond a few hundred metres, to stay cheap.

**What was built:**
- **Port** (`src/city/portMesh.ts`, `src/city/port.ts`; placed in `layout.ts`):
  - Piers 72 × 215 m reach out from the port district (falling back to any working stretch of coast), with quay walls down to the seabed.
  - On each pier: a container yard with stacked boxes, gantries and trucks, plus a service road to the street network.
  - Three ship-to-shore cranes line the berth, booms over a moored container ship.
  - Every seed tested gets a port.
- **Airport** (`src/city/airportMesh.ts`): reserved as a terrain site (`kind: 'airport'`) before lakes and mountains claim the land, with a 1.3 km runway, or 1 km where that won't fit.
  - Placed 450 m to 1.6 km from the city, clear of every site; highways route round it, and the field is flattened with banks.
  - Runway markings as planned, plus edge, threshold and approach lights.
  - A parallel taxiway with five links and blue edge lights.
  - An apron with stands, jet bridges and up to 7 airliners in assorted liveries.
  - A glass terminal with a roof canopy, a control tower, two hangars, a striped car park and an access road.
  - Every seed tested gets an airport.
- **Railway** (`src/city/railway.ts`, `railMesh.ts`, `trains.ts`):
  - **In the city:** the line is a main road flagged `rail` in the road graph, so blocks form round it.
    - About 35 % of the side streets that meet it keep a level crossing; the rest stop short and are pruned, so blocks merge along the line.
    - Block edges facing the track get a mesh fence, with no lamps and no lot fronts.
    - The central station is placed on the line.
  - **Outside the city:** A* on a 24 m cost grid (water, towns, the island, the airport and the city are off limits; slopes, mountains and farmland cost extra).
    - Chaikin smoothing and relaxation, with the track straight through the stations.
    - Height profile: the ground averaged, then a 2 % ruling grade, with the start and each highway crossing pinned (measured max 2.2–2.8 %).
    - Cut and fill with banks; trees cleared.
  - **Town stations:** platform, canopy, station building and clock, plus an access road into the town.
  - **Track:** ballast with shoulders, sleepers every 1.8 m, rails, contact wire and cantilever masts every 60 m; flush crossing panels at level crossings, and crossing gear (raised red / white arms, twin red lamps).
  - **The line:** from the island over the bridge's track, through the city, past every town, and 1.8 km beyond the map edge over the horizon terrain. It's 11–16 km long and passes 1–3 town stations.
  - **Trains:** 1–4 push-pull sets of four carriages that bend round curves, brake into every station, dwell 14 s, and reverse at the ends.
- **Street furniture** (`src/city/furniture.ts`):
  - traffic lights with visors at junctions of main roads (one axis green, the other red, glowing at night)
  - hydrants about every 85 m, pad-mounted transformers in dense districts
  - utility poles with crossarms, pole-top transformers and three sagging wires (one side of each residential street)
  - bus stops on arterials
  - Built per 220 m chunk and hidden beyond 520 m.
- **Costs:** the city plan now takes ~2.4–3.5 s (the rail cost grid and A* add ~1 s).
- **Tests:** all four plans on two seeds generate with 0 errors; the build passes.

## Airport life, a working railway, real farms, a bigger city (done)

The user's feedback: the airport needs a lot of work (more detailed aircraft, animation, things beside the aircraft such as passenger stairs); make the railway work and bridge over the roads instead of cutting them; the road into the solar park runs through it; replace the map-drawn farms with the Building Lab's farms; make the city bigger.

- **Bigger region and city:** the map is 5.76 km (961² samples, still 6 m cells) and the main city is ~1.3 km in radius (it was ~0.95 km). There are now 2,000–3,800 lots per region (960–1,540 before). The city plan takes ~2–3 s in the browser.
- **Aircraft** (`src/city/aircraft.ts`), in four types: narrow-body twin, wide-body twin, four-engine double-decker and high-wing turboprop. Each has:
  - a tapered nose with a windscreen and an upswept tail cone
  - cabin window lines, a cheatline, door outlines and a belly fairing
  - wings with thickness, sweep and dihedral, winglets and flap-track fairings
  - engines with intake, fan face, exhaust cone and pylon, or propellers on the turboprop
  - a fin in the airline's colours with a logo, tailplanes (a T-tail on the turboprop), landing gear with bogies, and navigation lights
  - eight liveries
- **Ground equipment:** baggage tug and carts, belt loader, catering truck on its scissor lift, fuel tanker, mobile passenger stairs, pushback tug, ground power unit and cones.
- **Airport** (`src/city/airportMesh.ts`):
  - **Stands:** contact stands with lead-in lines, stop bars and safety boxes. Each jet bridge (rotunda, telescopic tunnel, cab and drive wheels) docks at the aircraft's forward door. A full ground crew works round each parked aircraft.
  - **Remote stands:** aircraft served by passenger stairs at both doors, with apron buses.
  - **Terminal and landside:** a terminal under a vaulted roof with skylights; a raised departures road with its ramps over the arrivals road; a kerbside canopy, taxis and buses; a loop road and a car park full of cars.
  - **Other buildings:** a control tower with a base building; hangars, one with an aircraft in maintenance; a cargo terminal with a freighter; a fire station with crash tenders across the runway; a fuel farm; a radar tower.
  - **Airside extras:** floodlight masts, windsocks, an ILS localizer and glide-slope antenna, hold bars on the links, and a perimeter fence.
- **Air traffic** (`src/city/airTraffic.ts`):
  - Three aircraft cycle: approach on a 3° glide slope with a flare, braking rollout, taxi-in to a free stand, park, push back tail-first, start engines, taxi out, hold short, line up, take off (rotate, climb, gear up) and come back later.
  - The runway is a single token. Aircraft on the ground keep their distance from whatever is ahead, and a push-back waits until the ground is quiet.
  - Beacons and strobes flash. Baggage trains and an apron bus drive a loop round the stands and stop for aircraft. The radar turns.
  - A headless run of 1,500 s gives clean cycles with no conflicts.
- **Railway** (`railway.ts`, `railMesh.ts`, `trains.ts`):
  - **No more cut streets:** every side street runs under the line.
  - **Through the city:** the line runs on a viaduct high enough to clear every street under it (lifted over each crossing, 3 % ramps). Hammerhead piers are placed clear of the roads below, with a grass strip under the deck between the streets.
  - **From the island:** the rail deck rises off the island bridge (the bridge is now 23 m wide, with a double-track deck), and the road deck stays at its own level.
  - **Outside the city:** the line bridges every highway and road it crosses (2 % ramps, viaduct at the crossing). Routing avoids running alongside highways, and the line avoids the power station.
  - **Double track** throughout, with right-hand running. The tracks spread round island platforms and merge at the ends of the line. Catenary masts stand outside each track.
  - **Stations:** island platforms with canopy, benches, lamps, name boards and platform-end signals. Town stations add a building, footbridge and forecourt. The central station on the viaduct adds a glazed concourse under the deck. The Building Lab's train station becomes a 'through' station (hall, forecourt and park-and-ride, no tracks of its own).
  - **Trains:** each train keeps to its own track. Trains stop centred on each platform and hold at a signal until the merged stretch at the end of the line is free, then reverse there. They keep a safe headway behind the train ahead.
- **Power station:** it is turned to face the junction that serves it, so its access road runs straight to the gate and never across the site.
- **Farms:** the terrain no longer paints fields or hedgerows. Each farm site is filled with a grid of Building Lab farms (crop, dairy, orchard, greenhouse, village) fronting farm tracks, with a spine track out to the road network. They keep clear of the railway, highways and roads (80–100 farms per region).
- **Testing:** all four plans on six seeds generate with 0 errors; every farm, power-station and station model builds; rail grades stay at or under 3 % outside the bridge hump. City-page debug option: `?focus=power|farm|airport|terminal|stand|kerb|runway|station|townstation|viaduct|bridge`.

## Motorway, a bigger port, airport road and aircraft fixes (done)

The user's feedback: the aircraft have a hump in the middle and the tail logo crosses the fin; the airport road doesn't reach the car park; a block in the centre of the city shows bare white ground; the port should be bigger, and its road shouldn't run over water or end abruptly at the gate; add a motorway that crosses the region, with a good-looking interchange at the city entry.

- **Aircraft:** the belly fairing was an ellipsoid stretched vertically through the fuselage (the hump). It now lies along the fuselage. The fin's top edge was inverted, which twisted the fin across itself; it is now a proper swept fin, and the logo disc is sized and centred inside its outline.
- **Airport access road:** it used to leave the landside loop and run straight back under the car park, terminal, apron and runway to a city on the far side. It now leaves through the landside gate, rounds the end of the airfield (clear of the approach lights) and goes on to the nearest junction.
- **Bare blocks:** a paved block that is under half built over, or has more than 12,000 m² left empty (big blocks only get lots round their edges), becomes a green square with trees.
- **Port:**
  - One big container terminal (150 × 300 m where it fits), with berths, cranes and a ship on each side that has deep water.
  - A strip of reclaimed land from the terminal gate to the nearest junction carries the access road, so it never crosses water.
  - On that strip (`portMesh.ts`, `PortLand`): a gate complex (canopy over the lanes, booths, barrier arms, trucks queueing), a truck park with angled bays, waiting trucks and a drivers' canteen, an empty-container depot with stacks and a reach stacker, and floodlight masts.
- **Motorway** (`src/city/motorway.ts`, `motorwayMesh.ts`):
  - **Where it meets the city:** it picks a point on one of the city's highways just past the built-up edge, with open ground round it (landward side preferred). Failing that, it builds a new city entry road out to the interchange and on to the nearest town.
  - **Route:** A* on a 24 m grid from each end of a ±260 m straight run through the interchange out to a dry map edge (skewed crossings are tried too). It avoids water, the city, towns, the airport and the island; slopes, mountains, farmland and running alongside highways cost extra. It continues 1.5 km past each map edge.
  - **Profile:** a 4 % grade, level through the interchange, raised on bridges (piers clear of the roads below) over every road and highway it crosses, including the airport and power-station roads. The railway bridges over the motorway in turn.
  - **Carriageways:** three lanes each way with lane and edge lines, hard shoulders, a concrete median barrier, twin-arm lamp columns and guardrails.
  - **Cloverleaf interchange:** the city road is carried over the motorway on a dual-carriageway bridge. Four 270° loop ramps (radius 42 m) and four outer ramps run round them; raised ramps get decks and piers. Lamp columns line the loops, and gantry signs sit over both carriageways on each approach. The crossed highway is straightened through it and cut round it.
  - Farms, the power station and the railway keep clear of the interchange, and farm tracks never cross the motorway at grade. A "City Interchange" label is added, the motorway shows in orange on the minimap, and `?focus=interchange` / `?focus=port` open the camera there.
- **Testing:** every seed tested (1–9, all four plans) gets a motorway and interchange and a full-size port. All farm, power-station and station models build; the build passes.

## Fix: buildings on roads (done)

The user's screenshot (seed 36079, old city) showed buildings standing on streets, on both sides of the city.

- **Cause:** the big reserved buildings (schools, parks, the zoo, hospital, bus stand, hotels) reserve ground beside a main road using the area's simplified, straight-edged outline. A curving road (ring roads, the old city's circular road) can bulge several metres inside those chords. When such a building's block didn't form, it was also built on its own pad regardless of the roads.
- **Fix:**
  - reservations are tested against the real main-road lines
  - a building placed on its own pad is skipped if it would touch a road
  - a final pass drops any lot whose ground crosses road asphalt, along with its label
  - the strip mall no longer builds past the front of a shallow lot (its row is now shallower)
- **Test:** a headless check builds every lot's model and tests its footprint against all road surfaces. It finds 0 buildings and 0 lots on roads on seed 36079 (radial, grid and old city) and on seeds 1 and 2. Before the fix it found 4 buildings and 14 lots on seed 36079. All landmarks are still placed.

## Street life: cars and people in a blocky toy style (done)

The user asked for cars and people on the streets in a blocky toy style (blocky, bright plastic), with animation, no collisions and a real traffic system. Cars should drive between proper places (a house to a building's car park) and come back, and the existing car models should be reused.

- **Toy vehicles** (`src/buildings/mesher/toyMesher.ts`):
  - Cars come in six types (sedan, hatchback, SUV, van, pickup, taxi): chunky bodies in bright plastic colours, round studs on the roofs, big tyres with white hubs, bumpers, and lamps that glow at night.
  - Parked car props and the moving cars use the very same model. Car parks and driveways use the bright toy palette.
  - Buses, trucks, ambulances, fire engines, garbage trucks and the trains get the same toy wheels and roof studs.
- **Cars** (`src/city/traffic.ts`):
  - **Who drives:** the moving cars are the city's parked driveway cars. Each is taken out of its house lot's model, so it's never drawn twice. It waits at home, drives to a free front-row stall in a shop's, office's or public building's car park, parks there for a while, drives back to its own driveway, and repeats. Some cars set off as the page opens.
  - **Network:** streets, rural roads, the highways between the towns and the interchange overpass. Routes are by travel time (Dijkstra), with no U-turns and a small penalty for turns.
  - **Driving:** right-hand traffic on lane lines and curves through junctions. Cars reverse out of driveways and stalls, and reverse back in where the car was parked facing the street.
  - **No collisions:**
    - Each car tests its own footprint along its path against every other car's footprint (a rectangle test, so angles are caught) and against people, and brakes so it never touches.
    - Junctions are reserved: a car enters only when its way through doesn't come near another car that's in the junction, nothing is standing on its way, and there's room on the far side. Only the first car in a queue may claim a junction, and only one car at a time per exit lane.
    - Junctions too close to wait between are claimed together. Signalised junctions run a two-phase cycle (green / amber / all-red), nearby signals run in step, and the lamps light up to match.
    - A car only pulls out of a lot when the lane is clear.
- **Pedestrians:**
  - About 1,000 blocky toy figures (head with a face, hair, torso, swinging arms and legs) walk round the blocks on the sidewalks, keeping right.
  - Now and then one crosses to the next block at a corner, waiting at the kerb until no car is near. Cars stop for people. People stop for moving cars and for each other, and let a waiting car go first after a moment.
  - Walks that would stray onto a road are dropped.
- **Layout fix found along the way:** a highway's join to a town now picks a junction it can reach without cutting across a block.
- **Cost:** about 2 ms per traffic update at 30 updates a second (instanced meshes, a handful of draw calls). People more than 700 m from the camera are hidden, and parked cars are only rewritten when they stop.
- **Testing:** a headless simulation over seeds 1–3 (15 minutes each, about 270–615 cars, 1,000+ people, 800+ trips) gave 0 car-to-car overlaps (rectangle test) and 0 people inside cars. The last-resort unjam (a car stuck for over two minutes out of sight is sent home) fired on 3–13 trips per run. Screenshots show the toy cars, figures and follow camera.
- **City page:** a "🚗 cars and people" toggle; `?follow=car` / `?follow=person` chase the nearest moving car or walker; `?focus=traffic` looks at a busy junction; `?traffic=0` turns it off.

## Toy-style trees, switchable (done)

The user asked for "high texture" trees in the toy (Roblox-like) style, with a menu option to switch between them and the old ones.

- **Switch:** "🌳 tree style" in the City menu (Classic / Toy), also `?treestyle=toy`; the Building Lab has the same switch. The terrain forests swap at once. The city's lots re-mesh in the background, nearest chunks first, with the old meshes staying up until their replacements are built (`CityChunks.remesh`, mesh generations per level).
- **Lot trees** (`lotMesher.ts` `toyTreeMesh`, shared state in `src/render/treeStyle.ts`), in brighter plastic greens:
  - broadleaf: a ringed trunk with a root flare, and a canopy of a big smooth ball plus three smaller balls in two tones
  - conifer: three stacked cones and a ball tip
  - palm: a segmented, ringed, leaning trunk, chunky drooping fronds and coconuts
  - shrub: a ball cluster
  - far LOD: low-poly balls; massing LOD: one round canopy
- **Forests** (`src/render/toyForest.ts`): the same tree positions, sizes and per-tree tints. Generated textures: round plastic studs (highlight and shadow) over the leaves, planked bark with grain and knots on the trunks. Full ball-cluster trees within 320 m of the camera and a single textured ball or cone beyond, re-sorted as the camera moves (instanced: six draw calls per detail level).
- **Cost:** near-detail lot meshes about 1.5x the classic triangles (2.2M vs 1.4M over 300 lots), far detail about +10 %. Forest far trees are about 45 triangles each (classic 30).
- **Not yet checked on screen:** the dev server was stopped for low memory, so this round has only been typechecked, built and measured headlessly.

## Port connection and stray road loops (done)

The user found ports that weren't connected to the main city, and small road loops that only joined themselves.

- **Port** (`layout.ts`, step 4'): now placed after the highways are joined to the towns, so it can find the main road network (`mainNetwork`: the largest connected street network, counting the highway links as joins).
  - It looks at up to 8 junctions of the main network within 1.1 km, at three port sizes.
  - The access road may not cross another road or a block, run over open water, or climb onto high ground.
  - The terminal itself must not cover any road.
  - Over 40 seeds every port is connected, with 0 road crossings and 0 lots on roads. Seed 2644 still has no port (as before).
- **Stray loops** (`joinNetwork`): after a town's streets are built, each piece of road cut off from the rest is joined back by the shortest usable route (up to 600 m) or dropped. Blocks served only by a dropped piece go with it.
- **Still open:** the island's streets can't be reached by cars over the bridge.

## A livelier city: Starlight Square, billboards and the sky (done)

The user asked to make the city feel much more alive, with screens and billboards like New York's Times Square.

- **Starlight Square** (`src/city/cityLife.ts`): the busiest downtown junction gets a label and up to about 50 screens.
  - The screens go on the fronts of the buildings within 120 m, and on the side walls of corner buildings that face a street.
  - Screen types:
    - wide and tall LED screens playing a playlist of ads with slide transitions
    - scrolling news tickers
    - vertical signs on building corners (one per corner)
    - printed billboards
  - **Walls:** stacked volumes (a podium and tower, or a tower built slab by slab) are merged into one tall wall, and walls that overlap in one plane are thinned to one. This keeps screens from overlapping and flickering. Screens stand clear of balconies and fire escapes on dark bezels.
  - **Searchlights:** 4 sweep the sky from the tallest buildings at night.
  - **Crowds:** people look up, take photos, wave, chat in groups, cheer and wait at the kerb. Food carts have striped umbrellas and a vendor. They use the toy figures, now shared in `src/city/toyPeople.ts`.
- **Across the city:**
  - billboards on V-shaped poles along the highways and the motorway
  - rooftop billboards on flat roofs, most in the CBD (some LED)
- **Sky:**
  - a blimp with its own LED screens circling the city
  - flocks of birds with flapping wings
  - hot-air balloons with burner flames out beyond the edge of town
- **Ads** (`src/render/adAtlas.ts`): made-up brands and headlines drawn on canvas atlases (16 landscape, 16 portrait, a ticker strip). The shaders work in linear colour, and each screen's ad number is a `flat` varying. An interpolated ad number had made screens speckle, with each triangle showing a different ad.
  - LED screens get a pixel grid that fades out where it would shimmer.
  - Screens glow at night.
- **Cost:** 40–100 ms to build, about 50–70k triangles, a handful of instanced draw calls.
- **City page:**
  - a "✨ screens, billboards, sky" toggle (`?life=0` turns it off)
  - `?focus=square`, `?focus=billboard` and `?focus=blimp` fly the camera to each
- **Known:** at night a light-coloured ad right in front of the camera can look washed out by the bloom.

## Street life, city life, the landmark, and the building systems (done)

The user asked to work through the whole "Next" list.

- **Deterministic generation** (`src/core/dmath.ts`): Node and Chrome gave different `Math.sin`, `cos`, `tan`, `atan`, `atan2`, `exp`, `log` and so on in the last bits, enough to lay out a different city. Generation now uses fdlibm-style versions built only from + − × ÷ and `sqrt` (which are exact everywhere), within 4e-16 of the built-ins. Layout, terrain and buildings use them; meshers and animation keep `Math`. Seeds 1411, 1000, 7 and 4151 gave identical lots, roads and terrain in Node and Chrome.
- **Street life** (`src/city/traffic.ts`):
  - **Buses:** two city loops (red and blue, 9 stops each, 3 buses each) and a green bus out to each town. Stops are in the lane on the arterials, with a shelter, bench and flag. Buses wait 7–14 s at each stop.
  - **Delivery trucks:** 14 depots in industrial and port yards. Trucks drive to shop fronts 300 m–3 km away, stand in the lane for 14–26 s, then go back.
  - **Motorway traffic:** the carriageways (one lane each way), the 8 cloverleaf ramps (one-way edges, exits leaving the lane 50 m before the ramp, entries joining 50 m after) and the crossroad are in the road graph. 40 visitors come onto the map at either end: about half drive straight through, the rest visit somewhere in town and leave. They are hidden while off the map and enter only into a clear lane. Speeds go up to 26 m/s.
  - New toy models: a bus and a box delivery truck. Collision checks use each vehicle's own width and length.
  - **People go indoors:** about 1,200 doors (shop, office, flat and house fronts, from each building's ground-floor wall) plus the station entrances and metro stairs. A passer-by sometimes walks to a door (stations and metros more often), is out of sight for 6–56 s, and comes back out. About 5 % of people are indoors at any moment.
  - **Fewer jams:** junctions claimed together now also need the street between them to be clear (this fixed a gridlock between two close junctions). Cars in the same lane can follow each other through the motorway's long merge and exit boxes. The look-ahead now sees a bus or truck standing in the lane.
  - **Cost:** about 5 ms per update for ~600 vehicles and ~1,000 people (the spatial grid is now 32 m, and the look-ahead searches round the middle of its stretch of road).
- **City life** (`src/city/cityLife.ts`):
  - **Market squares in the towns:** screens, tickers, vertical signs and crowds, on a smaller scale.
  - **Nightlife:** about 36 clubs and bars with neon signs, door frames, rope lines, bouncers and queues. Night-only crowds and chat groups.
  - **Street performers:** breakdancers, buskers, living statues, jugglers and bucket drummers, each with props and a half-ring of watchers. `?focus=performer&act=N`, `?focus=club`, `?focus=townsquare`.
  - **The island by car:** a road along the bridge deck joins both landings to the streets.
  - **Terrain fix:** terrain detail now updates once after a build, not only after the camera first moves (the island road had looked buried under sand).
- **Toy style for the rest:** airliners with studded fuselages and wings, bright plastic liveries and toy wheels; the airport ground equipment in toy yellow and white with studs; helicopters as blocky studded cabins on chunky skids.
- **Supertall landmark** (tower design `supertall`, one per city as a special): about 480–560 m, an octagonal core with four wings that step back in a spiral, and a lit crown under a 95–135 m spire. It goes on a 54 × 54 m lot in the CBD near the centre, labelled Sky / Horizon / Crown / Pinnacle Tower. `?focus=supertall`.
- **Small street extras** (`src/city/furniture.ts`, kept clear of hydrants, transformers and bus stops):
  - metro entrances (stairs under a glass canopy with a lit sign) in the city's centre districts
  - kiosks
  - chai stalls (a cart with a stove and kettle under a striped canopy, plastic stools)
  - telecom masts in residential districts
  - About 15 metro entrances, 40 kiosks, 85 chai stalls and 8 masts per region.
- **Graveyards** (civic form `graveyard`): a whitewashed wall with a gateway, a central path, rows of headstones (some crosses), cypress-like trees along the walls and a caretaker's hut. 2–8 per region, in residential districts and towns. `?focus=graveyard`.
- **B1, corner buildings** (`src/buildings/types/corner.ts`): where avenues meet at an angle, the rectangular lots leave the block corner empty. A third packing pass finds each such corner: two long edges with only the short chamfer between them, the corner where their lines meet. It fits the biggest kite-shaped lot there, minus the chamfer. The building either follows both streets in two wings around a back courtyard (a concave V footprint from two convex volumes, clipped to the lot), or is a single set-back wedge. Offices downtown, flats elsewhere. 12–33 per region. Lots now carry an optional outline (`poly`), used for their ground and the road check. `?focus=corner&n=N`.
- **B6, visual style switch** (`src/render/visualStyle.ts`): "🎨 style" in the City menu, or `?style=realistic`. Toy is the default. Realistic drops the studs, gives the wheels grey hubs, mutes the paint on cars, buses, trucks, aircraft, ground equipment and helicopters, and uses the classic trees. The layout is the same in both. Switching rebuilds the region with the same seed.
- **B7:** the chunks already had three levels (near detail within 260 m, far within 900 m, massing everywhere).
- **B8, stress test** (Building Lab): `?stress=30` (or "🧪 stress grid N×N") lays out 900 random buildings in rows. `&bench=20` orbits the camera for 20 s drawing every frame, then reports average fps, 95th-percentile and worst frame times, draw calls and triangles (stats panel, console, `body[data-bench]`). Headless (CPU rendering): 900 lots, 570 chunks, about 1,300–1,400 draw calls and 1.2 M triangles on screen; generation 0.65 s. Frame rates need a real GPU.
- **Debug and camera:** `?follow=bus|truck|visitor`, `?focus=busstop&stop=N`, `?warm=N` (runs the traffic N seconds ahead, for screenshots).
- **Testing:** headless traffic runs, 8 minutes each, on seeds 1000, 7 and 1411:
  - Every role makes trips: 22–23 bus legs, 13–22 deliveries, 25–45 visitor trips, about 250 car trips.
  - Car unjams fell to 3–4 % of trips.
  - Overlap samples are 0–2, except one car-park standoff on seed 1000 (two cars manoeuvring, cleared by the unjam valve).
  - The port test still connects the port on 39 of 40 seeds, as before. Screenshots checked the bus stop, motorway coach, truck, station, airport (both styles), supertall (day and night), graveyard, metro entrance and corner buildings.

## Beaches, a pleasure pier, lighthouses and theme parks (done)

The user asked for beaches (lighthouses, attractions, sports and so on) and amusement parks.

- **Beach planning** (`src/city/beach.ts`, run at the end of the layout):
  - Rays along the coast find the waterline. Each point measures how much sand lies behind it: it marches inland until the ground climbs past 3.6 m or reaches a road, lot, railway, motorway, port or airport.
  - Runs at least 150 m long with 26 m or more of sand become beaches: up to 4 on the city coast (about 3.3–3.7 km in all) and up to 2 on the island ('Lagoon Beach'). Each is labelled.
  - The longest city beach gets a 150–200 m pier where the sea is clear on both sides.
- **Lighthouses:**
  - One goes on the best headland 0.85–3.2 city radii out (the most sea around it, unbuilt, gently sloping, not on an island). Another goes on the nearest wild islet's high point.
  - Red and white bands, a gallery, a lantern that glows at night, and a keeper's cottage.
  - At night a pair of beams sweeps round.
- **Beach furniture and life** (`src/city/beachProps.ts`, `src/city/leisure.ts`):
  - **Boardwalk:** runs along the back of the sand, with lamps, benches and strollers. Every 90 m a walkway runs down to the water, with a shower and an ice-cream cart.
  - **Lifeguards and buoys:** every 144 m stretch has a lifeguard tower with a guard, and a line of buoys 36 m out.
  - **Stretch types:** each stretch is one of these:
    - *public:* dense umbrellas and towels with sunbathers lying and sitting, windbreaks, sandcastles with kids digging, beach huts at the back, people wandering to the water
    - *resort:* rows of matching umbrellas with loungers, and a beach bar with a barman and customers
    - *sports:* volleyball courts where four players rally a ball, and a beach-football pitch where eight players chase the ball, plus spectators and frisbee pairs
    - *quiet:* kite flyers with kites in the sea breeze, and a surf shack
  - **In the water:** swimmers (some crawling along the shore), people treading water, rafts, and an inflatable water park off the main beach.
  - **Boats:** loops checked to stay in open water. Sailing boats heel; there are also jet skis, a speedboat towing a banana boat, pedalos and kayaks.
  - **Night:** sunbathers, swimmers and players go home; boardwalk strollers stay.
- **The pleasure pier:**
  - A 9 m deck on piles that ramps up from the sand, with railings, lamps and benches.
  - A 50 × 40 m head with a big wheel, a carousel, a drop tower, a helter-skelter and an arcade pavilion.
  - Anglers with rods at the rails, queues and strollers.
- **Theme parks** (civic form `themePark`, `src/buildings/types/civic/themePark.ts`, one per city as a special in a residential district):
  - **Ground and plan:** a lawn with a gate arch, ticket booths, car parks, a fence, a hub fountain, paths to every ride, stalls with string lights and trees.
  - **Rides** (`src/city/rides.ts`, all animated):
    - a roller coaster on its own track: lift hill, banked drop, camelback, vertical loop, brake run and a station, with a five-car train running a lift/coast/brake/wait cycle
    - a big wheel
    - a carousel with bobbing horses
    - a chair swing whose seats fly out as it spins
    - a drop tower with a free-fall cycle
    - a swinging pirate ship
    - teacups
    - bumper cars that bounce off the walls and each other
  - **People:** queues at each ride, cheering onlookers at the coaster and drop tower, strollers on the paths, customers and vendors at the stalls.
- **Fix:** a special built on its own pad inside a block that had been made into a green square (the theme park, the zoo) now sits above that block's ground. The block's grove trees and any lots under it are cleared.
- **Cost:** leisure builds in 0.5–1 s. One update takes about 0.7–1 ms with rides within 2.2 km, boats within 3 km, and people posed only within about 520 m (only those are packed into the instance buffers).
- **GUI and debug:**
  - Toggle: "🎡 beaches & theme parks" (or `?leisure=0`).
  - Views: `?focus=beach|islandbeach|pier|lighthouse|aquapark|volley|beachbar|themepark|coaster`.
- **Checked:**
  - Headless builds on seeds 1000, 7, 1411, 1, 4151, 2 and 2644: every seed has a theme park with 6–7 rides, a pier with 3 rides, 48–72 boats and 1,600–3,700 people.
  - Screenshots of the beach (two seeds), volleyball, beach bar, pier (two seeds), theme park (day and night), coaster and lighthouse at night.

## Fixes: motorway gaps, jet bridges, the pirate ship (done)

The user's feedback: some boarding bridges aren't connected to the terminal, the pirate ship swings below the ground, and the motorway is missing parts on seed 1.

- **Motorway** (the road was all there, but hidden or broken up in places):
  - **Grass over the road:** each 10 m step of grading raised the ground its neighbour had just flattened. `gradeStrip` now sets each terrain sample once, from the nearest point of the road.
  - **Coarse terrain:** the distant terrain levels cut through the road with their large triangles. `capGround` (last step of the layout) stores the highest the ground may be under the motorway, ramps, crossroad, highways and railway (`map.cap`). Every level stays below it, deeper the coarser it is.
  - **Past the map edge:** the horizon ground covered the motorway and the railway (by up to 5.9 m). `horizonAt` now matches the rendered triangles, and `clearHorizon` lifts both lines over them.
  - **Flicker from high up:** the depth buffer couldn't separate road and ground from 2 km away. The near plane now moves out as the camera climbs.
  - **Interchange:** the crossroad's ends are graded where they meet the highway (there was a gap on each side), and the motorway joins its straight run on a wide curve (it used to turn by 45-90 degrees in one step).
  - **Route:** it keeps off the map's border, and its two halves stay at least 150 m apart (on seeds 3, 6 and 8 they ran on top of each other).
- **Jet bridges:** the terminal was 440 m long, but the outermost stands' bridges dock 231 m and 249 m from its middle. It is now 516 m long, with the roof, departures deck, canopy and ramps to match.
- **Pirate ship:** the flat hull's ends reached further from the pivot than its middle, down through the platform. The keel now follows an arc about the pivot, so the gap to the platform (0.5 m) is the same all the way through the swing.
- **Checked:** on 13 seeds (1-9, 1000, 1411, 4151, 2644) no point of the motorway, ramps, crossroad or highways lies under the rendered terrain at any detail level. Seed 1 traffic run: no overlaps. Screenshots of seed 1.

## Drive around (done)

The user asked to be able to drive around the city.

- **Getting in:** "🚗 Drive a car (F)" in the City menu, the F key, or `?drive=1`. The car starts on the street nearest to where the camera is looking. Esc or F gets out; a new region or a "Go to" button does too.
- **Keys:** W / S go, brake and reverse, A / D steer, Space handbrake (drifts), C camera (chase, far, bumper), V vehicle, R back on the road. Drag looks round, the wheel sets the distance, and a click on the minimap moves the car to the road there.
- **Vehicles** (`src/city/drive.ts`): sedan, hatchback, SUV, pickup, van, taxi, delivery truck and city bus, each with its own speed, grip and steering. Wheels turn, the body leans, brake lamps light, and headlights light the road at night.
- **Ground and walls** (`src/city/driveWorld.ts`): the triangles of the scene's own meshes, indexed when the car comes near them. Flat ones are ground, steep ones at the car's height are walls. Streets, bridge, motorway, port, airport, boardwalks, buildings, fences, lamp posts and forest trees all count. In the water the car sinks and is put back on the nearest road.
- **Traffic** (`traffic.ts`: `setPlayer`, `vehiclesNear`, `laneNear`): other cars brake for the player's car and it bumps off them. People on the sidewalks jump aside.
- **Cost:** under 2 ms a frame. Detail distances are shorter while driving (170 m / 450 m).
- **Checked** in Chrome on seeds 1 and 7: an autopilot drove every highway, the motorway both ways, the crossroad, all eight ramps and the island bridge without leaving the surface; 22 minutes of random driving in all eight vehicles had no falls, no jams and nobody inside the car.
- **Limits:** the crowds at the squares, clubs, beaches and theme park don't react (the car passes through them). No sound yet.

## Frame rate (done)

Measured on an Iris Xe laptop (on battery) at 1600 × 900, this version against the one before it, in turns:

| View | Before | After |
|---|---|---|
| Overview, seed 1 | 21-22 fps, 1,470 draw calls, 2.8M triangles | 30 fps (the animation cap), 650 draw calls, 1.6M triangles |
| Driving downtown, seed 7 | 24-25 fps | 35-42 fps |
| Starlight Square, seed 1 | 10-21 fps | 18-21 fps |

- **Meshes** (`MeshBuilder.build`): indexed, with shared corners stored once, 4-byte normals and 8-byte colours.
- **Distant city** (`cityChunks.ts`): where a block of 3 × 3 chunks shows its massing, one merged mesh per material stands in for it.
- **Cars and people** (`render/view.ts`): only those in view are packed into the instanced meshes and uploaded. Cars past 420 m lose their wheels and trim.
- **Forest** (`terrain/mesh.ts`): full trees within 420 m, simple ones beyond. **Airport car park**: boxes beyond 420 m. Terrain skirts share the ground's draw call.
- **Draw order** (`main.ts`): by material and kind of mesh, as three.js looks the shader up again at every change between them (79 changes a frame, now 7).
- **Animation timer**: carries over what's left of each 1/30 s, so it reaches 30 fps instead of waiting a whole extra frame.

## More landmarks, softer window light at night (done)

Four landmarks join the supertall in every city, each a civic lot (`types/civic/monuments.ts`) built round one big prop (`mesher/landmarkMesher.ts`):

| Landmark | Where | What |
|---|---|---|
| Observation tower (City / Lookout / Skyline / TV Tower) | towards the water, off downtown | ~250 m: a visitor hall, a tapering concrete shaft, a glazed pod (a saucer, or a sphere on three legs), a sky deck, a red and white mast with aviation lights. Fountains and flags at the entrance. |
| Victory / Freedom / Unity Gate | between downtown and Central Park | A triumphal arch with columns, reliefs, an attic and a bronze figure; lamps along the arch at night. An avenue up to it between two reflecting pools with jets and flags. |
| Museum | by Central Park | Two floors of arched windows, a columned portico with a pediment, a dome on a drum (lead, copper green or gilt), a forecourt with fountains and statues. |
| Freedom Minar / Victory Column | further out, in a garden | A tower on a terraced star plinth: a flared fluted foot, galleries ringed with lamps, a domed kiosk. Four walks, fountains and flower beds. |

- The props keep their full shape at the far level of detail and a simpler one in the massing, so they stay on the skyline from anywhere (big domes, over 8 m, now show in the massing too).
- Placement draws from its own random stream; the new lots still shift the rest of each city a little.
- `?focus=tower|gate|museum|minar` looks at each one; the Lab has them under civic form "landmarks".

Night: lit windows were near-white with a bloom halo. Rooms now glow at roughly half the strength, in a warmer colour, and vary from dim to bright; office floors (curtain walls, punched grids, the distant massing) leave more panes dark. Shopfronts and signs are a little brighter than windows, as before.

## Sky: clouds, sun, moon and stars (done)

One shader dome (`render/sky.ts`) behind the city, the Building Lab and the Terrain Lab, in place of the flat background colour:

- **Day:** blue overhead fading to a hazy horizon (the fog takes the horizon's colour, so the land fades into it), the sun with a glow, clouds drifting slowly, bright towards the sun and grey underneath.
- **Night:** a deep blue-black sky; stars that twinkle, with a few bright ones, fading out towards the horizon; a faint Milky Way with more, fainter stars along it; the moon (a lit sphere with darker seas, a soft edge and a halo that blooms a little); dim clouds, silvered near the moon and faintly warm underneath from the city.
- The sun and the moon stand on the light's bearing, so shadows agree with them. They are drawn at most 22° up: the orbit camera never looks higher than the horizon plus half its field of view.
- **Clouds:** a "☁ clouds" slider in View (0 = clear), or `?clouds=0..1`; default 0.45. `?hide=sky` turns the dome off.
- **Cost:** it's drawn last among the opaque things at the far plane, so it only shades the pixels where sky shows. Over the whole screen at 1600 × 900 on the Iris Xe: about 3 ms by day and 5 ms at night. A typical view shows sky on a third of the screen or less.

## Next
- Frame-rate tuning on the real GPU: run the Lab's `?stress=30&bench=20` and the city, then set the budget (the city is at about 1,200 draw calls).
  - Lab: the stress test averaged 22 fps before the frame-rate work; not measured again since.
  - City: see "Frame rate" above. Busiest view left: Starlight Square at about 20 fps (buildings are about 10 of its 24 ms on the GPU). Next step there: detail distances that adapt to the frame rate.
- Check the toy trees and the new toy aircraft on screen on a real GPU.
- Car parks: two cars manoeuvring in the same car park can still block each other until the unjam valve sends one home.
- The realistic style could also cover the people and the parked buses, trucks and service vehicles in lots (they keep their toy colours).
- Beaches: two neighbouring beaches can meet at a corner, and their boardwalks then cross at an angle. The theme park rides could get night lighting (only the big wheel's bulbs glow). Street-life cars could drive to the beach and theme park car parks.
