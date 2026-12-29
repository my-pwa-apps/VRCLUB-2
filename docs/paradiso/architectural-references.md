# Paradiso main hall: architectural references

All dimensions live in [`PARADISO_VENUE`](../../js/paradisoLayout.js). One Babylon unit is one
metre. The world frame: **+x is the guest's left when facing the stage**, **+z points to the
entrance**, the stage is at -z. Plan coordinates map as `x = 10.47 − plan_x`, `z = plan_y − 16.25`.

Confidence: **High** = written on the technical plan or measured from it at its printed scale;
**Medium** = derived from the plan, the historical sections or photographs that agree with each
other; **Low** = a visual estimate.

## Sources

| Source | Used for |
|---|---|
| [Paradiso "Main Hall Layout", Oct 2022, 1:100 (official PDF)](https://assets.paradiso.nl/images/info/Paradiso_MainHall_Layout_22-10-1.pdf) | Plan geometry, clearances, stage heights, raised floors, bar, FOH, columns, PA positions, entrance |
| [Rijksmonument 6400](https://monumentenregister.cultureelerfgoed.nl/monumenten/6400) | 1879–80 building by G.B. Salm for the Vrije Gemeente; listed monument |
| [amsterdam-monumentenstad.nl, object 6584](https://amsterdam-monumentenstad.nl/database/grachtenboek_objecten.php?id=6584) | Cast-iron columns, wooden barrel vault, opened 2 May 1880 |
| G.B. Salm's 1879 design drawings, [Stadsarchief Amsterdam](https://archief.amsterdam/beeldbank/010056918964) 010056918963–968 (ground plan, gallery plans, sections, front and rear elevations) | Vault profile, gallery heights, apse, windows, **entrance wing, vestibule, gallery stairs, front doors, steps and façade** |
| [STUDIO AI, Paradiso renovation](https://studio-ai.nl/project/paradiso/) | The second gallery was later extended and a new stairwell added (position not published) |
| [Wikimedia Commons, Category: Paradiso (Amsterdam)](https://commons.wikimedia.org/wiki/Category:Paradiso_(Amsterdam)) (CC0, public domain, CC BY and CC BY-SA photographs) | Balustrades, lambrequins, frieze, stage dressing, rig, atmosphere |
| [Paradiso: stained-glass windows](https://paradiso.nl/en/info/about-us/glas-in-loodramen) | The windows are recent artworks; their design was **not** copied |
| NPO 3FM article on the venue | The second gallery was added in 2002 |

No photograph, drawing, artwork or model from these sources is embedded in the application.

## Confirmed dimensions (technical plan)

| Item | Value | Used | Confidence |
|---|---|---|---|
| Stage width | 10.50 m | `stage.halfWidth` 5.25 | High |
| Stage heights | 0.90 / 1.20 / 1.50 m | 1.20 (medium) | High |
| Rear stage height | 1.50 m | `stage.rearHeight` | High |
| Clearance between balconies | 10.25 m | first gallery `edgeX` 5.125 | High |
| Clearance between PA subs | 10.73 m | `pa.subX` | High |
| Side area height / step | 0.40 / 0.20 m | `sideFloor` | High |
| Black backdrop height | 2.70 m | `backdrop.height` | High |
| Hall clearance | ~11 m | aisle ceiling 11.0 | Medium |
| Side clearance | ~3.5 m | first gallery soffit (3.9 over a 0.4 floor) | Medium |

The balcony-clearance and sub-clearance labels sit on lines of slightly different drawn length
than their values; the values printed on the plan were used.

## Derived dimensions

| Item | Value | How | Confidence |
|---|---|---|---|
| Interior width | 19.1 m | plan walls (scale verified against the 3.20 m and 2.55 m dimensions) | High |
| Entrance to apex of apse | ~22.3 m | plan | High |
| Stage front / depth | z −6.44, main stage 3.2 m plus 2.55 m rear stage | plan | High |
| Apse wall | arc R 10.37 m, flat shoulders beyond ±6.8 m | circle fitted to plan vectors | Medium |
| Columns | ⌀0.18 m at ±6.56 m, 3.69 m spacing, rear pair ±2.68 m | plan circles | High |
| Raised floors | rounded corners and outline | plan curves | High |
| Bar, FOH desk, riser | plan rectangles | plan | High |
| Rear gallery edge and central bulge | z 6.8, r 0.85 m | dashed gallery line on the plan | Medium |
| Vault | spring 11.3 m, apex 13.5 m, half-span 6.56 m | 1879 cross-section scaled against the plan width | Medium |

## Estimated dimensions

| Item | Value | Confidence |
|---|---|---|
| First gallery deck | 4.3 m (side clearance and section agree) | Medium |
| Second gallery deck / edge | 7.2 m / ±6.75 m | Low |
| Balustrade | 1.05 m | Medium |
| Apse windows: sill 6.1 m, tops 10.1–10.5 m, widths 1.65 / 2.5 / 1.65 m | from photographs and the sections | Low–Medium |
| Frieze band | 4.55–5.55 m | Low |
| Lighting truss | 10.2 m high, ±5 m, from over the stage to the back of the dance floor (z −7.6 to 6.6) | Low |
| PA top, DJ table position | 8.0 m, z −7.6 (table 4.2 × 1.0 m to hold the club desk) | Low |
| Steps at both ends of the stage front, from the raised side floor | added so the stage can be reached; not on the plan | — |

## Entrance wing, stairs and street (1879 drawings)

| Item | Value | Confidence |
|---|---|---|
| Vestibule from the hall wall to the front doors | 9 m (scaled from the ground plan) | Medium |
| Front stairs: one on each side of the vestibule, climbing outward to the first gallery | as drawn; lengthened to 5.7 m and straightened into one flight so it is comfortable to walk in VR | Medium for position, Low for slope |
| Long flight along the hall's rear wall to the second gallery | position from the first-floor plan | Medium |
| Outer width of the building | 20.4 m (matches the plan and the hall model) | High |
| Façade: brick, stone bands, window arrangement, corbel frieze, central gable, roof | painted as original art after the front elevation | Medium (design drawing, not today's façade) |
| Street level 0.75 m below the hall floor; entrance steps | front elevation | Medium |
| Weteringschans, tram tracks, canal houses opposite, lamps and bicycles | illustrative only | Low |

The building's current staircases (changed in later renovations, including the new stairwell) could not
be traced from any published drawing, so the 1879 layout is used.

## Assumptions and simplifications

- The Oct 2022 configuration is modelled; Paradiso reconfigures the stage, FOH and lighting per event.
- Side windows, doors and wall ornament are simplified.
- The apse stairs and the spiral stair on the 1879 plan are not modelled.
- The front rooms, upstairs small hall, basement, toilets and the sides of the street are not modelled.
- The DJ booth on the stage is NOCTURNE's club set-up, not a Paradiso fixture.

## Unavailable or unverified

- No sectional drawing of the current building with heights, and no survey of the second gallery,
  was found; its height and depth are estimates.
- No measured drawing of the windows, balustrade castings or column capitals.
- Nothing was measured on site.
