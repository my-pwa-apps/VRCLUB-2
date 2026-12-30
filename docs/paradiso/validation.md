# Paradiso: validation

## Automated

- `test/paradiso.test.mjs`: venue registry and room namespaces, floor and walk levels, the walk
  from the floor into the vestibule, up both entrance stairs to both galleries, down again and out
  into the street, every viewpoint, dancer and guest spot and walker round on a real surface,
  distinct characters per tier, optics, the five show programs (known look keys, Architectural
  never strobes), the default show's strobe and laser rules, floor-spot chase limits, the floor-spot
  desk and the detail governor.
- `test/gashouder-venue.test.mjs`: venue URL selection, including Paradiso.
- `test/e2e/paradiso.spec.mjs` (Chromium with an emulated Quest 3): all viewpoints at the right
  level, spectator camera and return, Safe Mode, VR walking onto the raised rear floor and up an
  entrance stair, VR travel to a gallery and the VR Show page.
- `npm run check`, `npm run lint`, `npm run build` (production bundle loaded Paradiso without
  errors).

## Manual, desktop (real GPU)

Screenshots of every viewpoint and all five lighting programs were inspected and corrected
(culled balcony soffit, dark raised floors, figures blocking viewpoints, flat FOH screens, gear
glowing under stage light). Final views are in [screenshots/](screenshots/).

| | |
|---|---|
| ![Entrance](screenshots/entrance.jpg) | ![From the stage](screenshots/from-the-stage.jpg) |
| ![Second gallery](screenshots/second-balcony.jpg) | ![Side gallery](screenshots/side-balcony.jpg) |
| ![Rear of hall](screenshots/rear-of-hall.jpg) | ![Trance peak](screenshots/trance-peak.jpg) |
| ![Vestibule](screenshots/vestibule.jpg) | ![Weteringschans](screenshots/street.jpg) |

The whole route (vestibule, both front stairs, the long flight, both galleries and their guard
rails, back down and out into the street) was walked on desktop with real camera collisions.

Multiplayer was checked against the relay code running locally (presence and show following
between two Paradiso clients; a NOCTURNE client in the same-named room saw nobody). Voice, SFU
media and the deployed relay were not exercised.

## Known issue

At load a single frame can log `GL_INVALID_OPERATION … uniform buffer that is too small` when
the shared DJ monitor code adds a light after the monitors first drew. It did not recur after
that frame.

## Not verified

- No physical Meta Quest test: comfort, scale perception, frame rate, controller use and audio
  spatialisation in the headset are unverified.
- Acoustics were checked by code and tests, not by listening in the venue.
- No comparison on site with the real hall.

## Regression review

Shared changes are guarded by `venueId === 'paradiso'` or venue data, except: the session panel
text orientation fix (all venues), the venue registry for URL selection, per-venue relay room
suffixes (empty for NOCTURNE and Gashouder), the venue name in invite links, and an optional
per-venue optical surface list. An independent read-only review found room-name, live-event,
spectator-pose, saved-room, allocation and dispose issues; they were fixed and the affected tests
re-run. NOCTURNE and Gashouder loaded without GL errors in the same
checks; the existing unit and contract tests pass.

## Meta Quest 3S checklist

1. Open `…/?venue=paradiso`, start VR: you stand near the entrance, facing the stage.
2. Compare eye height and door/railing/stage scale with your expectation.
3. Walk onto the raised sides and rear (two 0.2 m steps); confirm no jitter or falling through.
4. Try walking into the stage face, columns and walls; none should be passable.
5. Teleport (comfort mode) onto the floor, raised areas, stage and both galleries.
6. Walk out into the entrance vestibule, up a front stair and the long flight to both galleries and
   back; check comfort on the flights and turns.
6a. Walk up the steps at either end of the stage; check the DJ table holds the desk comfortably and
    the hall feels dark enough (and not too dark to move around).
7. Use the VR menu: both travel pages, each gallery, the DJ view; return to the floor.
8. Cycle all five Show programs; trigger **Drop Now**; check that Safe Mode removes flashes.
8a. Play a full set in Paradiso Classic and watch for the five acts; judge floor-spot brightness from
    the floor and a gallery, and whether the strobes are comfortable.
9. Listen on the floor, under a gallery and from the gallery; music should change subtly, never
   drop out.
10. Stand in smoke at a peak and look around; check for comfort and hard sprite edges.
11. Note frame rate on Balanced, High and Ultra (the Quest browser's performance overlay), from the
    floor and the top gallery.
12. Join a room from two devices in Paradiso; check avatars stand on floors and galleries.
13. Play 20 minutes; watch for heat throttling or a browser reload.
