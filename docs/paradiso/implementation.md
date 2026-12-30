# Paradiso: implementation notes

Paradiso is the third venue next to NOCTURNE (default) and the Gashouder. Choose it on the splash
screen or with `?venue=paradiso`. Dimensions and sources:
[architectural-references.md](architectural-references.md).

![Dance floor](screenshots/dance-floor.jpg)

## Modules

| File | Contents |
|---|---|
| `js/venues.js` | `window.Venues`: known ids, names, relay room namespace per venue |
| `js/paradisoLayout.js` | `PARADISO_VENUE` (frozen dimensions) and `ParadisoLayout` (floor/walk levels, apse, vault, viewpoints, crowd and guest spots including walking rounds, rig, acoustic zones, ray intersection) |
| `js/paradisoArt.js` | Runtime-painted original artwork, including the façade, canal houses and street |
| `js/paradisoVenue.js` | Hall geometry, materials, collision, lights, bar, FOH, DJ set-up (mixin) |
| `js/paradisoBuilding.js` | Entrance wing with the gallery stairs, front doors, steps and the Weteringschans (mixin) |
| `js/paradisoShow.js` | Five Show Director programs and the eased architectural light |
| `js/paradisoSpots.js` | Floor spots: 24 beat-chased par cans with beams, floor pools and lenses (three instanced draws, no extra lights) |
| `js/paradisoExperience.js` | Detail governor, wandering spectators, guest LOD, room ambience, spectator camera (mixin) |

All dimensions come from `PARADISO_VENUE`; change an estimate there and the geometry, walking
surfaces, spawns, optics and tests follow.

## Integration points

- Venue resolution (`01-core.js`, `ui-init.js`), room bounds and lights; the NOCTURNE street,
  restroom and branding are not built in Paradiso.
- Walking: `mezzanine.js` follows `ParadisoLayout.walkLevel()` (0.2 m steps, 0.4 m raised areas,
  the stage by the steps at both ends of its front, two galleries). XR teleport floors are the hall
  floor, raised areas, stage and its steps, and gallery decks.
- Leaving the hall: walk out through the open centre doors into the entrance vestibule (1879 plan).
  A straight stair climbs outward on each side to the first gallery; from there a long flight
  behind the hall's rear wall leads to the second gallery. The front doors open onto the steps and
  the Weteringschans. The wing and street are only drawn from the back of the hall onward; the
  music is muffled inside the wing and outside.
- People: dancers plus spectators at the rails, bar, vestibule and door, and a few who walk their
  own round. Each is a different character model. A walker's position depends only on shared room
  time, so everyone in a room sees the same.
- Travel: fourteen viewpoints in the desktop **Go to** menu and two VR travel pages; a desktop
  spectator camera (any key or click returns).
- Show: `ShowDirector.programsForVenue('paradiso')` returns Paradiso Classic, Amsterdam Techno,
  House & Disco, Trance and Architectural. Cues keep the shared musical structure; Architectural
  replaces strobing set-pieces with calm ones. Safe Mode rules are the shared ones.
- Hall light: the four club programs keep the architecture as a dim silhouette (environment
  reflections, fill, ambient and wall washes turned down) so the show carries the room.
  **Architectural** is the house-lights look.
- Audio: PA positions, a brick-hall reverb profile (`roomAcoustics.js`), listener zones under the
  galleries and on the gallery levels, procedural bar glasses and applause on a drop (quiet,
  follows the Ambience slider).
- Multiplayer: Paradiso clients join `<room>~paradiso` on the relay, so its coordinates never mix
  with another venue's. Invite links carry `venue=paradiso`. The deployed Worker needs no change.

## The default show (Paradiso Classic)

Programmed as a night in five acts, in 8 and 16 bar phrases. The shared director picks the act from the
music's energy, and only at the end of a phrase.

| Act | Cues | Idea |
|---|---|---|
| Arrival | candlelight, first light, mirror stars, teal tide | the room appears; moving heads mostly dark |
| Pulse | red heartbeat, gold groove, violet lasers alone, white call and response, slow teal beams | establishes the groove; a strobe on each bar in the groove |
| Climb | floor spots every 4 beats, then 2, then 1; a held blue breath of narrow shafts | tension; then the shared four-bar countdown with its strobe ladder and blackout |
| Drop | white crossed beams and red lasers alone, rows racing to the stage, prism canopy, a four-bar strobe storm, the drop again | the biggest looks, kept for the peak |
| Afterglow | liquid blue, mirror ball, warm sunrise | comedown, strobe-free |

House rules (unit-tested): lasers and spots never share a scene (in every Paradiso program, including
the countdown), one laser idea at a time; strobes only in the pulse, climb and drop, bar
accents everywhere except the storm and the release; breakdowns are strobe-free; the floor spots never
step faster than 2.5 times a second (every 4 beats or slower under Safe Mode). The other club programs
use the same floor spots and peak accents in their own colours; Architectural keeps them off.

## Floor spots and controls

The laser canopy stands on three stage totems. There is no laser sheet and there are no sheet controls:
the hall is too small for one.

Light in the air (`js/paradisoAir.js`, no scene lights): a drifting noise field streaks every beam
(floor, moving head, laser, canopy); floor spots also light the haze particles and the people in their
cones; strobes light people and the architecture from the fixtures that fire, so surfaces facing the
truss flash and the undersides stay dark, with only a small ambient lift. The 18 stage pars over the DJ
belong to the spot rig: they throw beams onto the stage and are dark in laser scenes and blackouts.

Paradiso has no LED wall, so its Effects panel, VR Effects page and VJ desk offer **Floor spots**,
**Floor chase** (checkerboard, wave to stage, left/right, diagonal, orbit, converge, sparkle, breathe),
**Chase step** (1, 2, 4 or 8 beats) and **Floor spot brightness** instead. The settings are shared with
the room and saved in lighting presets made in Paradiso. Importing those presets to a phone account
needs a Worker built with the updated `link/presetValidation.js`.

## Fixed in passing

The session panels ("Self-service water", "Room feedback") were painted upside down in every
venue (`texture.update(false)`); they now read correctly.

## Venue rules for shared features

Saved private-room bookmarks are kept per venue. Uploaded-avatar sharing uses the relay's room
name. A live event opened in the wrong venue is refused; its `private-live-…` overflow rooms are
venue-neutral, so a guest who deliberately picks another venue after opening an invitation could
still be placed there. The spectator camera is local: others keep seeing you where you were.

## Limitations

- The front rooms, upstairs small hall and toilets are not modelled; the street is a short,
  illustrative stretch with painted façades.
- Heights of the second gallery, windows, truss and DJ table are estimates.
- The stage steps are an addition for access; the floor plan shows none.
