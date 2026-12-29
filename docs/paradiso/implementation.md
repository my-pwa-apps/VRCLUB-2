# Paradiso: implementation notes

Paradiso is the third venue next to NOCTURNE (default) and the Gashouder. Choose it on the splash
screen or with `?venue=paradiso`. Dimensions and sources:
[architectural-references.md](architectural-references.md).

![Dance floor](screenshots/dance-floor.jpg)

## Modules

| File | Contents |
|---|---|
| `js/venues.js` | `window.Venues`: known ids, names, relay room namespace per venue |
| `js/paradisoLayout.js` | `PARADISO_VENUE` (frozen dimensions) and `ParadisoLayout` (floor/walk levels, apse, vault, viewpoints, crowd/guest/audience spots, rig, acoustic zones, ray intersection) |
| `js/paradisoArt.js` | Runtime-painted original artwork |
| `js/paradisoVenue.js` | Geometry, materials, collision, lights, bar, FOH, DJ set-up (mixin) |
| `js/paradisoShow.js` | Five Show Director programs and the eased architectural light |
| `js/paradisoExperience.js` | Detail governor, balcony audience, guest LOD, room ambience, spectator camera (mixin) |

All dimensions come from `PARADISO_VENUE`; change an estimate there and the geometry, walking
surfaces, spawns, optics and tests follow.

## Integration points

- Venue resolution (`01-core.js`, `ui-init.js`), room bounds and lights; the NOCTURNE street,
  restroom and branding are not built in Paradiso.
- Walking: `mezzanine.js` follows `ParadisoLayout.walkLevel()` (0.2 m steps, 0.4 m raised areas,
  stage only from the stage, two galleries). XR teleport floors are the hall floor, raised areas,
  stage and gallery decks.
- Gallery stair: a doorway marked **BALCONY** in the rear wall, left of the FOH riser, leads to a
  switchback stair with landings and doors onto both galleries (walkable on desktop and in VR;
  also a **Gallery stairs** viewpoint).
- Travel: twelve viewpoints in the desktop **Go to** menu and two VR travel pages; a desktop
  spectator camera (any key or click returns).
- Show: `ShowDirector.programsForVenue('paradiso')` returns Paradiso Classic, Amsterdam Techno,
  House & Disco, Trance and Architectural. Cues keep the shared musical structure; Architectural
  replaces strobing set-pieces with calm ones. Safe Mode rules are the shared ones.
- Audio: PA positions, a brick-hall reverb profile (`roomAcoustics.js`), listener zones under the
  galleries and on the gallery levels, procedural bar glasses and applause on a drop (quiet,
  follows the Ambience slider).
- Multiplayer: Paradiso clients join `<room>~paradiso` on the relay, so its coordinates never mix
  with another venue's. Invite links carry `venue=paradiso`. The deployed Worker needs no change.

## Fixed in passing

The session panels ("Self-service water", "Room feedback") were painted upside down in every
venue (`texture.update(false)`); they now read correctly.

## Venue rules for shared features

Saved private-room bookmarks are kept per venue. Uploaded-avatar sharing uses the relay's room
name. A live event opened in the wrong venue is refused; its `private-live-…` overflow rooms are
venue-neutral, so a guest who deliberately picks another venue after opening an invitation could
still be placed there. The spectator camera is local: others keep seeing you where you were.

## Limitations

- The upstairs hall, foyers and toilets are not modelled; there is one gallery stair.
- Heights of the second gallery, windows, truss and DJ table are estimates.
- The balcony audience uses simple silhouettes that look mannequin-like at close range.
- In quiet cues the stage is deliberately dark, as in a club night; use **Architectural** for a
  lit hall.
- The stage is for the DJ and cannot be climbed from the floor.
